from __future__ import annotations

import asyncio
import math

import pytest

from pilot import driver as driver_module
from pilot.driver import Trouble

from .fake_robot import at
from .simulated import Bench, simulate


def distance(a, b):
    return math.hypot(a[0] - b[0], a[1] - b[1])


def test_direksiyona_gecince_robot_kumanda_kipine_girer():
    async def scenario():
        async with Bench() as b:
            assert b.got('status')[-1]['state'] == 'charging'
            await b.driver.take()
            assert b.robot.state == 4
            assert b.got('armed') == [{'on': True}]
            assert b.got('status')[-1]['state'] == 'remote'
            assert b.where() == at(0.25, 2.0), 'direksiyona geçmek robotu oynatmamalı'

    simulate(scenario)


def test_robot_istenen_hizda_ve_yonde_gider():
    async def scenario():
        async with Bench() as b:
            await b.driver.take()
            start = b.where()
            await b.hold(0.2, 0, 5)
            await b.driver.halt()
            await asyncio.sleep(1)
            assert distance(start, b.where()) == pytest.approx(1000, abs=60)

            heading = b.robot.a
            await b.hold(0, 1.0, 1)
            await b.driver.halt()
            await asyncio.sleep(1)
            assert b.robot.a - heading == pytest.approx(1.0, abs=0.15), 'artı w sola döndürmeli'

            moves = [m[0] for m in b.robot.sent('app_rc_move')]
            assert [m['seqnum'] for m in moves] == list(range(1, len(moves) + 1))

    simulate(scenario)


def test_hizlar_sinirlanir_ve_gecersiz_sayi_robota_gitmez():
    async def scenario():
        async with Bench() as b:
            await b.driver.take()
            await b.hold(math.nan, 0, 1)
            await b.hold(0.1, math.inf, 1)
            assert all(m[0]['velocity'] == 0 for m in b.robot.sent('app_rc_move'))
            await b.hold(9, -9, 0.5)
            fastest = b.robot.sent('app_rc_move')[-1][0]
            assert fastest['velocity'] == driver_module.MAX_SPEED
            assert fastest['omega'] == -driver_module.MAX_TURN

    simulate(scenario)


def test_direksiyonda_degilken_surus_istegi_yok_sayilir():
    async def scenario():
        async with Bench() as b:
            await b.hold(0.3, 0, 2)
            assert b.robot.sent('app_rc_move') == []

    simulate(scenario)


def test_dur_robotu_hemen_durdurur():
    async def scenario():
        async with Bench() as b:
            await b.driver.take()
            await b.hold(0.3, 0, 2)
            before = b.where()
            await b.driver.halt()
            await asyncio.sleep(0.1)
            assert not b.robot.moving
            await asyncio.sleep(2)
            assert distance(before, b.where()) < 40
            tail = [m[0] for m in b.robot.sent('app_rc_move')][-3:]
            assert all(m['velocity'] == 0 and m['omega'] == 0 for m in tail), 'dur komutu üç kez gitmeli'

    simulate(scenario)


def test_arayuz_susarsa_robot_durur():
    async def scenario():
        async with Bench() as b:
            await b.driver.take()
            await b.hold(0.3, 0, 2)
            before = b.where()
            await asyncio.sleep(3)  # tarayıcı dondu: ne sürüş ne dur geliyor
            assert not b.robot.moving
            assert distance(before, b.where()) < 0.3 * (driver_module.DEADMAN + 0.2) * 1000

    simulate(scenario)


@pytest.mark.parametrize('local', [True, False])
def test_baglanti_koparsa_robot_bir_saniyede_kendiliginden_durur(local):
    async def scenario():
        async with Bench() as b:
            b.device.local = local
            await b.driver.take()
            await b.hold(0.3, 0, 2)
            before = b.where()
            b.device.cut = True
            await b.hold(0.3, 0, 1.1)
            assert not b.robot.moving
            after = b.where()
            assert distance(before, after) <= 330
            await b.hold(0.3, 0, 5)
            assert b.where() == after
            assert any('yanıt vermiyor' in e['msg'] for e in b.got('error'))

    simulate(scenario)


def test_baglanti_geri_gelince_eski_komutlar_uygulanmaz():
    async def scenario():
        async with Bench() as b:
            await b.driver.take()
            await b.hold(0.3, 0, 1)
            b.device.cut = True
            await b.hold(0.3, 0, 3)
            await asyncio.sleep(1)  # kullanıcı da bıraktı
            stopped = b.where()
            b.device.cut = False
            await asyncio.sleep(15)
            assert distance(stopped, b.where()) < 5

    simulate(scenario)


def test_temizlik_surerken_once_izin_ister():
    async def scenario():
        async with Bench(docked=False) as b:
            b.robot.state = 5
            with pytest.raises(Trouble, match='temizlik yapıyor'):
                await b.driver.take()
            assert b.robot.state == 5
            await b.driver.take(force=True)
            assert b.robot.state == 4
            names = [name for _, name, _ in b.robot.log if name.startswith('app_')]
            assert names[:2] == ['app_stop', 'app_rc_start']

    simulate(scenario)


def test_dur_temizligi_duraklatir_hedefe_gidisi_keser():
    async def scenario():
        async with Bench(docked=False) as b:
            b.robot.state = 5
            await asyncio.sleep(10)
            await b.driver.halt()
            assert b.robot.state == 10
            await b.driver.goto(*at(4, 2))
            assert b.robot.state == 16
            await b.driver.halt()
            assert b.robot.state == 3

    simulate(scenario)


def test_robot_hata_verirse_direksiyon_birakilir():
    async def scenario():
        async with Bench() as b:
            await b.driver.take()
            await b.hold(0.2, 0, 1)
            b.robot.state, b.robot.error = 12, 8
            await b.hold(0.2, 0, 3)
            assert b.got('armed')[-1] == {'on': False}
            assert b.got('status')[-1]['error'].startswith('Robot sıkışmış')
            with pytest.raises(Trouble, match='sıkışmış'):
                await b.driver.take()

    simulate(scenario)


def test_robot_kipten_cikarsa_surus_istenince_yeniden_girer():
    async def scenario():
        async with Bench() as b:
            await b.driver.take()
            await b.hold(0.2, 0, 2)
            b.robot.state = 3
            await asyncio.sleep(5)
            assert len(b.robot.sent('app_rc_start')) == 1, 'sürülmüyorken kipe zorla girilmez'
            before = b.where()
            await b.hold(0.2, 0, 4)
            assert len(b.robot.sent('app_rc_start')) == 2
            assert distance(before, b.where()) > 400

    simulate(scenario)


def test_uzun_sure_surulmezse_direksiyon_birakilir():
    async def scenario():
        async with Bench() as b:
            await b.driver.take()
            await asyncio.sleep(driver_module.IDLE_RELEASE - 5)
            assert b.robot.state == 4
            await asyncio.sleep(15)
            assert b.robot.state == 3
            assert b.got('armed')[-1] == {'on': False}
            assert 'direksiyon bırakıldı' in b.got('notice')[0]['msg']

    simulate(scenario)


def test_hedefe_gider_ve_konumunu_bildirir():
    async def scenario():
        async with Bench() as b:
            await b.driver.take()
            target = at(2.5, 2.5)
            await b.driver.goto(*target)
            assert b.robot.sent('app_goto_target') == [list(target)]
            await asyncio.sleep(14)
            assert distance(b.where(), target) < 5
            last = b.got('pose')[-1]
            assert distance((last['x'], last['y']), target) < 60
            assert b.got('status')[-1]['state'] == 'idle'
            assert b.got('error') == []

    simulate(scenario)


def test_robot_hedefe_gitmezse_soylenir():
    async def scenario():
        async with Bench() as b:
            b.robot._app_goto_target = lambda _params: 'ok'
            with pytest.raises(Trouble, match='yola çıkmadı'):
                await b.driver.goto(*at(4, 2))

    simulate(scenario)


def test_istasyona_donus_robot_mesgulken_yeniden_denenir():
    async def scenario():
        async with Bench() as b:
            await b.driver.take()
            await b.hold(0.3, 0, 3)
            b.robot.refuse['app_charge'] = 3
            await b.driver.dock()
            assert b.robot.state == 6
            await asyncio.sleep(10)
            assert b.robot.state == 8
            await b.driver.dock()
            assert b.got('notice') == [{'msg': 'Robot zaten istasyonda.'}]

    simulate(scenario)


@pytest.mark.parametrize('diff', [False, True])
def test_surerken_konum_akar(diff):
    async def scenario():
        async with Bench(diff=diff) as b:
            await b.driver.take()
            await b.hold(0.2, 0, 1)
            b.events.clear()
            await b.hold(0.2, 0.2, 8)
            poses = b.got('pose')
            assert len(poses) >= (18 if diff else 4)
            assert b.got('map') == [], 'değişmeyen harita yeniden yollanmaz'
            # Bildirilen yer, ölçüldüğü andaki gerçek yere yakın olmalı.
            last_at, _, last = [e for e in b.events if e[1] == 'pose'][-1]
            travelled = 200 * (b.now() - last_at + last['age'] / 1000)
            assert distance((last['x'], last['y']), b.where()) <= travelled + 40

    simulate(scenario)


def test_kucuk_konum_sorgusu_desteklenmiyorsa_bir_kez_denenir():
    async def scenario():
        async with Bench(diff=True) as b:
            b.robot._get_dynamic_map_diff = lambda _params: 'unknown_method'
            await b.driver.take()
            await b.hold(0.2, 0, 5)
            assert len(b.robot.sent('get_dynamic_map_diff')) == 1
            assert len(b.got('pose')) > 2

    simulate(scenario)


def test_harita_degisince_yenisi_alinir():
    async def scenario():
        async with Bench(diff=True) as b:
            await b.driver.take()
            await b.hold(0.2, 0, 2)
            maps = len(b.got('map'))
            b.robot.nonce += 1
            b.robot.pixels = b.robot.pixels.replace(bytes([17 * 8 + 7]), bytes([19 * 8 + 7]))
            await b.hold(0.2, 0, 3)
            assert len(b.got('map')) == maps + 1
            assert b.driver._diff_ok

    simulate(scenario)


def test_harita_yoksa_soylenir_gelince_devam_edilir():
    async def scenario():
        b = Bench()
        b.robot.has_map = False
        async with b:
            await asyncio.sleep(12)
            assert 'kayıtlı harita yok' in b.got('nomap')[0]['msg']
            b.robot.has_map = True
            await asyncio.sleep(5)
            assert b.got('map')[0]['map']['rooms'] == {16: 'Salon', 17: 'Mutfak'}

    simulate(scenario)


def test_robot_kapanirsa_cevrimdisi_gorunur_acilinca_duzelir():
    async def scenario():
        async with Bench() as b:
            b.device.cut = True
            await asyncio.sleep(60)
            assert b.got('status')[-1]['state'] == 'offline'
            with pytest.raises(Trouble, match='ulaşılamıyor'):
                await b.driver.take()
            b.device.cut = False
            await asyncio.sleep(30)
            assert b.got('status')[-1]['state'] == 'charging'

    simulate(scenario)


def test_program_kapanirken_direksiyon_birakilir():
    async def scenario():
        b = Bench()
        async with b:
            await b.driver.take()
            await b.hold(0.3, 0, 1)
        assert not b.robot.moving
        assert b.robot.state == 3
        assert b.device.listeners == []

    simulate(scenario)


def test_yeni_pencere_son_durumu_alir():
    async def scenario():
        async with Bench() as b:
            await asyncio.sleep(5)
            seen = []
            b.driver.recap(lambda kind, **data: seen.append((kind, data)))
            assert [kind for kind, _ in seen] == ['map', 'status', 'pose']
            assert seen[2][1]['age'] > 1000

    simulate(scenario)
