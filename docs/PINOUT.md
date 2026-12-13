# FacePass — schema de conectare pe Arduino VENTUNO Q (5 module)

Sursa pinilor: varianta plăcii din core-ul Zephyr instalat
(`~/.arduino15/packages/arduino/hardware/zephyr/1.1.0/variants/arduino_ventuno_q_stm32h5f5xx/`,
`variant.h` + `.overlay`). Header-ul Arduino (D0–D13, A0–A5) e legat la **MCU-ul STM32H5**, nu la Linux.
Pinii de semnal sunt la **3.3 V**: nu aplica 5 V pe ei.

## Tabelul complet

| Modul | Pin modul | Pin VENTUNO Q | Semnal MCU | Notă |
|---|---|---|---|---|
| **Display ST7789V** (GMT020-02-7P) | SCL (= SPI SCK) | **D13** | PB13 · SPI2 SCK | comun cu RC522 |
| | SDA (= SPI MOSI) | **D11** | PB15 · SPI2 MOSI | comun cu RC522 |
| | CS | **D7** | PB3 | doar display |
| | DC | **D4** | PB6 | doar display |
| | RST | **D2** | PB0 | doar display |
| | VCC | **3V3** | — | 3.3 V |
| | GND | **GND** | — | |
| **RFID-RC522** | SCK | **D13** | PB13 · SPI2 SCK | comun cu display |
| | MOSI | **D11** | PB15 · SPI2 MOSI | comun cu display |
| | MISO | **D12** | PB14 · SPI2 MISO | doar RC522 (display-ul n-are MISO) |
| | SDA (= SS / CS) | **D10** | PB12 | doar RC522 |
| | RST | **D8** | PB4 | doar RC522 |
| | IRQ | neconectat | — | citire prin polling |
| | 3.3V | **3V3** | — | ⚠️ NU 5 V |
| | GND | **GND** | — | |
| **Servomotor** SG90 / MG996R | semnal (portocaliu/galben) | **D9** | PB7 · TIM4 CH2, 50 Hz | |
| | + (roșu) | **5V** (SG90) / sursă externă 5–6 V (MG996R) | — | vezi alimentarea mai jos |
| | − (maro/negru) | **GND** | — | GND comun cu placa |
| **LED verde** | anod (+, piciorul lung) | **D5** prin **220 Ω** | PB5 | acces permis |
| | catod (−) | **GND** | — | |
| **LED roșu** | anod (+) | **D6** prin **220 Ω** | PB2 | eroare / refuz / fraudă |
| | catod (−) | **GND** | — | |

Pini ocupați: D2, D4, D5, D6, D7, D8, D9, D10, D11, D12, D13.
Liberi: D0/D1, D3, A0–A5, D20/D21 (I2C4 SDA/SCL).

## Magistrala SPI partajată (display + RC522)

```
                 ┌──────── D13 (SCK) ────────┬──────────────┐
                 │                            │              │
VENTUNO Q ───────┼──────── D11 (MOSI) ───────┼──────┐       │
                 │                            │      │       │
                 ├──────── D12 (MISO) ──┐     │      │       │
                 ├──────── D10 ───────┐ │     │      │       │
                 ├──────── D8  ─────┐ │ │     │      │       │
                 │                  │ │ │     │      │       │
                 │               RST SS MISO SCK   MOSI      │   RC522 (3V3, GND)
                 │                                           │
                 ├──────── D7  ──── CS                       │
                 ├──────── D4  ──── DC          SDA(MOSI)  SCL(SCK)   ST7789V (3V3, GND)
                 └──────── D2  ──── RST
```

* **SCK și MOSI se leagă la ambele module** (în paralel). Fiecare modul are **CS și RST proprii**.
  Un modul ascultă traficul SPI doar când CS-ul lui e LOW.
* În `setup()`, sketch-ul pune ambele CS pe HIGH **înainte** de orice transfer, apoi
  inițializează display-ul și RC522. Display-ul merge la 16 MHz, RC522 la 4 MHz: fiecare bibliotecă
  își setează viteza în tranzacția proprie.
* Desenarea pe ecran și citirea cardului rulează în același fir (`loop()`, cu Bridge `provide_safe`),
  deci nu folosesc niciodată SPI-ul simultan.
* Folosește fire scurte (sub 15 cm), mai ales pe SCK.

## Servomotor (barieră)

* **De ce D9:** e singurul pin de pe header pe **TIM4 canalul 2**. Sketch-ul setează perioada la
  **20 ms (50 Hz)**, cu puls de 544–2400 µs pentru 0–180°, deci semnal hardware stabil, fără jitter.
  Biblioteca `Servo` nu merge pe VENTUNO Q: varianta plăcii nu definește timer-ul `counter_servo`.
* Comportament:
  * IDLE / SCANNING: **0°** (închis);
  * SUCCESS: urcă la **90°** (~0,3 s), stă **5 s**, apoi **coboară lin** (~1,8 s);
  * FRAUD / ERROR: **0° imediat**.
  * Siguranță: cât timp bariera e sus sau coboară, comenzile IDLE/SCANNING sunt amânate până se
    închide complet. FRAUD/ERROR o coboară imediat.
* Alimentare:
  * **SG90**: de la pinul **5V** al plăcii merge, dacă placa e alimentată cu o sursă bună (USB-C PD).
  * **MG996R**: consumă până la ~2,5 A la blocare. Folosește o **sursă externă de 5–6 V / 3 A**:
    `+` la servo, `−` la servo **și** la GND-ul plăcii (GND comun obligatoriu). Nu-l alimenta din placă.
  * Pune un **condensator electrolitic de 470–1000 µF / 10 V** între + și − lângă servo, contra
    căderilor de tensiune care pot reseta placa.
* Semnalul de 3.3 V e acceptat de SG90 și MG996R.

## Display ST7789V 240x320

* Folosit în **landscape** (320x240), cu Adafruit_GFX + Adafruit_ST7789.
* Modulul cu 7 pini nu are pin de backlight: lumina de fundal e mereu pornită.
* Ecrane:
  * **IDLE**: fundal albastru închis, „FACEPASS GATE”, „Apropie card NFC / sau spune numele”;
  * **SCANNING**: întâi „Va ascult...”; după identificare, **numele** (ex. „Jianu Ioan”),
    „Priveste in camera...” și „Datele biometrice se sterg la final”;
  * **SUCCESS**: fundal **verde**, „ACCES PERMIS”, „Distractie placuta!” (simultan cu bariera);
  * **FRAUD / ERROR**: fundal **roșu**, „ACCES REFUZAT” + motivul: „Fata nu corespunde!”,
    „Nume negasit”, „Poza/ecran detectat!”, „Bilet invalid”, „Verificare esuata”.
* Fontul nu are diacritice; aplicația le elimină automat („Ștefan” → „Stefan”).

## LED-uri

* 220 Ω la 3.3 V înseamnă ~5–6 mA. LED-urile verzi „pure” (Vf ~3 V) cer 68–100 Ω.
* **Verde**: o clipire scurtă la 3 s în IDLE, clipire rapidă în SCANNING, fix la SUCCESS.
  **Roșu**: fix 5 s la ERROR, intermitent rapid 8 s la FRAUD.
* Fără buzzer (decizie 2026-12-12): semnalele sonore vin doar din vocea de pe difuzorul WM8960.

## Audio (pe placă)

WM8960 Audio HAT: I2S + I2C-0 (0x1a), card `monaco-gertrude`, folosit prin PipeWire. Dacă după un
reboot lipsește (dmesg: `wm8960 0-001a: Failed to issue reset`):

```bash
echo 0-001a | sudo tee /sys/bus/i2c/drivers/wm8960/bind
systemctl --user restart wireplumber
```
