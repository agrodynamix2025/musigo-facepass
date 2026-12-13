// FacePass — partea de MCU (STM32H5 de pe Arduino VENTUNO Q)
//
// Module: RFID-RC522 + display TFT ST7789V 240x320 (SPI partajat), servomotor (barieră),
//         LED verde, LED roșu.
//
// Comunicare cu Linux prin Router Bridge (handler-ele „safe” rulează în firul loop(), deci
// display-ul și RC522 nu accesează niciodată SPI-ul în același timp):
//   Linux -> MCU:  Bridge.call("set_state", "SUCCESS", "Jianu Ioan")
//                  stări: IDLE | SCANNING | SUCCESS | FRAUD | ERROR ; al doilea argument = text
//                  (SCANNING: numele participantului; FRAUD/ERROR: motivul refuzului)
//                  Bridge.call("hw_status") -> "rc522=0x92 servo=0 tft=1"
//   MCU -> Linux:  Bridge.notify("nfc_card", uid_hex, data_hex, status)
//
// Cablaj (vezi ~/facepass/docs/PINOUT.md):
//   SPI comun:  SCK=D13 (RC522 SCK + TFT SCL), MOSI=D11 (RC522 MOSI + TFT SDA), MISO=D12 (doar RC522)
//   RC522:      SDA/SS=D10, RST=D8, 3V3, GND, IRQ neconectat
//   TFT ST7789: CS=D7, DC=D4, RST=D2, VCC=3V3, GND
//   Servo:      semnal=D9 (TIM4 CH2, 50 Hz), +5V, GND comun
//   LED verde=D5 (220 Ω), LED roșu=D6 (220 Ω)

#include <Arduino_RouterBridge.h>
#include <SPI.h>
#include <MFRC522.h>
#include <Adafruit_GFX.h>
#include <Adafruit_ST7789.h>
#include <zephyr/drivers/pwm.h>

// ---------------- pini ----------------
const int PIN_TFT_DC    = 4;
const int PIN_LED_GREEN = 5;
const int PIN_LED_RED   = 6;
const int PIN_TFT_CS    = 7;
const int PIN_RC522_RST = 8;
const int PIN_SERVO     = 9;   // PB7 = TIM4 canal 2
const int PIN_RC522_SS  = 10;
const int PIN_TFT_RST   = 2;

// Viteza SPI pentru display. Biblioteca Adafruit face init() la 32 MHz și nu permite altă valoare;
// pe fire de breadboard, cu RC522 pe aceeași linie SCK, la 16–32 MHz recepția SPI2 a STM32H5 pierdea
// biți și driverul Zephyr rămânea blocat în întrerupere (așteptând RXP) => tot MCU-ul „înghețat”.
const uint32_t TFT_SPI_HZ = 8000000;

// init() din bibliotecă apelează begin() (virtuală) cu 32 MHz; o suprascriem ca să folosească TFT_SPI_HZ
class GateTFT : public Adafruit_ST7789 {
 public:
  GateTFT(int8_t cs, int8_t dc, int8_t rst) : Adafruit_ST7789(cs, dc, rst) {}
  void begin(uint32_t freq = 0) override { Adafruit_ST7789::begin(TFT_SPI_HZ); (void)freq; }
};

MFRC522 rfid(PIN_RC522_SS, PIN_RC522_RST);
GateTFT tft(PIN_TFT_CS, PIN_TFT_DC, PIN_TFT_RST);

// ---------------- stări ----------------
// Prefix GS_: SUCCESS / ERROR există deja în HAL-ul STM32 (ErrorStatus)
enum GateState { GS_IDLE, GS_SCANNING, GS_SUCCESS, GS_FRAUD, GS_ERROR };
GateState state = GS_IDLE;
unsigned long stateSince = 0;
String stateText = "";

// cerere venită de la Linux, aplicată în loop()
volatile bool pending = false;
GateState pendingState = GS_IDLE;
String pendingText = "";

// ======================================================================
// Servomotor pe TIM4 CH2: perioadă 20 ms (50 Hz), puls 544–2400 µs pentru 0–180°.
// Biblioteca Servo nu merge pe VENTUNO Q (varianta nu definește nodul DT `counter_servo`),
// de aceea folosim direct driverul PWM Zephyr. TIM4 are prescaler 79 => 20 ms încap în 16 biți.
// ======================================================================
static const struct device *const pwm4 = DEVICE_DT_GET(DT_NODELABEL(pwm4));
const uint32_t SERVO_CH = 2;
const int SERVO_CLOSED = 0, SERVO_OPEN = 90;
const unsigned long BARRIER_OPEN_MS = 5000;
int servoRc = -1;
float servoAngle = SERVO_CLOSED;
int servoTarget = SERVO_CLOSED;
float servoStepDeg = 0;            // grade per pas de 20 ms (0 = salt imediat)
unsigned long servoLastStep = 0;

void servoWrite(float deg) {
  deg = constrain(deg, 0, 180);
  uint32_t us = 544 + (uint32_t)(deg * (2400 - 544) / 180.0f);
  servoRc = pwm_set(pwm4, SERVO_CH, PWM_MSEC(20), PWM_USEC(us), PWM_POLARITY_NORMAL);
}

void servoInit() {
  analogWrite(PIN_SERVO, 1);       // inițializează TIM4 și mută pinul pe funcția de timer (pinctrl)
  servoWrite(SERVO_CLOSED);
  Serial.println("servo pwm_set rc=" + String(servoRc) + (servoRc == 0 ? " (OK)" : " (EROARE)"));
}

void servoMove(int target, float degPerStep) {   // degPerStep = 0 => imediat
  servoTarget = target;
  servoStepDeg = degPerStep;
  if (degPerStep <= 0) { servoAngle = target; servoWrite(servoAngle); }
}

void servoUpdate() {
  if ((int)servoAngle == servoTarget || millis() - servoLastStep < 20) return;
  servoLastStep = millis();
  float d = servoTarget - servoAngle;
  servoAngle += (fabsf(d) <= servoStepDeg) ? d : (d > 0 ? servoStepDeg : -servoStepDeg);
  servoWrite(servoAngle);
}

// ======================================================================
// Display ST7789V 240x320, folosit în landscape (320x240)
// ======================================================================
const uint16_t C_NAVY   = 0x0010;  // albastru închis
const uint16_t C_INDIGO = 0x1008;
const uint16_t C_GREEN  = 0x0560;
const uint16_t C_RED    = 0xB800;
const uint16_t C_WHITE  = ST77XX_WHITE;
const uint16_t C_YELLOW = ST77XX_YELLOW;
const uint16_t C_CYAN   = 0x9FFF;
const uint16_t C_GRAY   = 0xBDF7;
bool tftOk = false;

// Scrie text centrat; micșorează automat mărimea ca să încapă pe lățime
void centered(const String &s, int y, uint8_t size, uint16_t color) {
  while (size > 1 && (int)s.length() * 6 * size > tft.width() - 12) size--;
  tft.setTextSize(size);
  tft.setTextColor(color);
  int w = s.length() * 6 * size;
  tft.setCursor((tft.width() - w) / 2, y);
  tft.print(s);
}

// Împarte textul în două rânduri la un spațiu, dacă e prea lung pentru mărimea dată
void centeredWrap(const String &s, int y, uint8_t size, uint16_t color) {
  int maxChars = (tft.width() - 12) / (6 * size);
  if ((int)s.length() <= maxChars) { centered(s, y, size, color); return; }
  int cut = s.lastIndexOf(' ', maxChars);
  if (cut <= 0) cut = maxChars;
  centered(s.substring(0, cut), y, size, color);
  centered(s.substring(cut + 1), y + 10 * size, size, color);
}

void drawScreen() {
  if (!tftOk) return;
  switch (state) {
    case GS_IDLE:
    case GS_SCANNING:                            // mod citire permanent: fundal negru, fără albastru
      tft.fillScreen(ST77XX_BLACK);
      centered("GATA DE CITIRE", 34, 3, C_WHITE);
      tft.drawFastHLine(40, 72, tft.width() - 80, C_GREEN);
      if (state == GS_SCANNING && stateText.length() && stateText != "CARD") {
        centered(stateText, 100, 3, C_YELLOW);     // numele celui citit (card)
        centered("Priviti camera", 150, 2, C_WHITE);
      } else {
        centered("Card NFC", 104, 3, C_GREEN);
        centered("sau priviti camera", 150, 2, C_WHITE);
      }
      break;
    case GS_SUCCESS:
      tft.fillScreen(C_GREEN);
      centered("ACCES", 40, 5, C_WHITE);
      centered("PERMIS", 92, 5, C_WHITE);
      centered("Distractie placuta!", 170, 2, C_WHITE);
      if (stateText.length()) centered(stateText, 200, 2, C_WHITE);
      break;
    case GS_FRAUD:
    case GS_ERROR:
      tft.fillScreen(C_RED);
      centered("ACCES", 30, 5, C_WHITE);
      centered("REFUZAT", 82, 5, C_WHITE);
      centeredWrap(stateText.length() ? stateText : String("Eroare"), 158, 3, C_YELLOW);
      break;
  }
}

// ======================================================================
// Stări: LED-uri + barieră + ecran
// ======================================================================
void applyState(GateState s, const String &text) {
  state = s;
  stateText = text;
  stateSince = millis();
  digitalWrite(PIN_LED_GREEN, LOW);
  digitalWrite(PIN_LED_RED, LOW);
  switch (s) {
    case GS_IDLE:
    case GS_SCANNING:
      if (servoTarget != SERVO_CLOSED) servoMove(SERVO_CLOSED, 1.0f);   // închide lin, dacă era deschisă
      break;
    case GS_SUCCESS:
      digitalWrite(PIN_LED_GREEN, HIGH);
      servoMove(SERVO_OPEN, 6.0f);                 // ridică bariera (~0.3 s)
      break;
    case GS_ERROR:
      digitalWrite(PIN_LED_RED, HIGH);
      servoMove(SERVO_CLOSED, 0);                  // bariera jos imediat
      break;
    case GS_FRAUD:
      servoMove(SERVO_CLOSED, 0);                  // bariera jos imediat; LED roșu intermitent în animate()
      break;
  }
  drawScreen();
}

// Handler Bridge (rulează în firul loop(), prin provide_safe): doar înregistrează cererea
bool set_state(String name, String text) {
  name.trim();
  name.toUpperCase();
  if (name.startsWith("STATE_")) name = name.substring(6);
  GateState s;
  if (name == "IDLE") s = GS_IDLE;
  else if (name == "SCANNING") s = GS_SCANNING;
  else if (name == "SUCCESS") s = GS_SUCCESS;
  else if (name == "FRAUD") s = GS_FRAUD;
  else if (name == "ERROR") s = GS_ERROR;
  else return false;
  pendingState = s;
  pendingText = text;
  pending = true;
  Serial.println("state=" + name + " text=" + text);
  return true;
}

byte rc522Version = 0;
String hex2(byte b) { const char* h = "0123456789ABCDEF"; String s; s += h[b >> 4]; s += h[b & 15]; return s; }

extern volatile int bootStep;
const char *STATE_NAMES[] = {"IDLE", "SCANNING", "SUCCESS", "FRAUD", "ERROR"};
String hw_status() {
  return "boot=" + String(bootStep) + " state=" + STATE_NAMES[state] + " barrier=" + String((int)servoAngle) +
         " rc522=0x" + hex2(rc522Version) + " servo=" + String(servoRc) + " tft=" + String(tftOk ? 1 : 0);
}

void animate() {
  unsigned long t = millis() - stateSince;
  switch (state) {
    case GS_IDLE:       // verde: scurt aprins la 3 s
      digitalWrite(PIN_LED_GREEN, (t % 3000) < 60 ? HIGH : LOW);
      break;
    case GS_SCANNING:   // verde clipește rapid
      digitalWrite(PIN_LED_GREEN, (t % 400) < 200 ? HIGH : LOW);
      break;
    case GS_SUCCESS:    // verde 2 s, apoi înapoi în modul citire (bariera coboară lin)
      if (t > 2000) applyState(GS_IDLE, "");
      break;
    case GS_ERROR:      // roșu 2 s, apoi modul citire
      if (t > 2000) applyState(GS_IDLE, "");
      break;
    case GS_FRAUD:      // roșu intermitent 3 s, apoi modul citire
      digitalWrite(PIN_LED_RED, (t % 300) < 150 ? HIGH : LOW);
      if (t > 3000) applyState(GS_IDLE, "");
      break;
  }
}

// ======================================================================
// RC522 / MIFARE Classic / NDEF
// ======================================================================
// Cheile pentru sectoarele NDEF: NFC Forum (aplicațiile de telefon), fabrică, MAD
const byte KEYS[][6] = {
  {0xD3, 0xF7, 0xD3, 0xF7, 0xD3, 0xF7},
  {0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF},
  {0xA0, 0xA1, 0xA2, 0xA3, 0xA4, 0xA5},
};
const int NKEYS = sizeof(KEYS) / 6;
const int MAX_SECTORS = 4;          // sectoarele 1..4 = 192 octeți de date

bool reselect() {                   // după o autentificare eșuată cardul trebuie selectat din nou
  rfid.PICC_HaltA();
  rfid.PCD_StopCrypto1();
  byte atqa[2]; byte sz = sizeof(atqa);
  if (rfid.PICC_WakeupA(atqa, &sz) != MFRC522::STATUS_OK) return false;
  return rfid.PICC_ReadCardSerial();
}

bool readSector(int sector, String &out, bool &terminated) {
  int first = sector * 4, trailer = first + 3;
  for (int k = 0; k < NKEYS; k++) {
    MFRC522::MIFARE_Key key;
    memcpy(key.keyByte, KEYS[k], 6);
    if (rfid.PCD_Authenticate(MFRC522::PICC_CMD_MF_AUTH_KEY_A, trailer, &key, &rfid.uid) == MFRC522::STATUS_OK) {
      for (int b = first; b < trailer; b++) {
        byte buf[18]; byte len = sizeof(buf);
        if (rfid.MIFARE_Read(b, buf, &len) != MFRC522::STATUS_OK) return false;
        for (int i = 0; i < 16; i++) { out += hex2(buf[i]); if (buf[i] == 0xFE) terminated = true; }
      }
      return true;
    }
    if (!reselect()) return false;
  }
  return false;
}

void pollRfid() {
  static unsigned long lastPoll = 0, lastSent = 0;
  static String lastUid = "";
  if (millis() - lastPoll < 150) return;
  lastPoll = millis();
  if (!rfid.PICC_IsNewCardPresent() || !rfid.PICC_ReadCardSerial()) return;

  String uid;
  for (byte i = 0; i < rfid.uid.size; i++) uid += hex2(rfid.uid.uidByte[i]);
  if (uid == lastUid && millis() - lastSent < 3000) { rfid.PICC_HaltA(); return; }   // anti-dublură

  String data, status = "OK";
  MFRC522::PICC_Type type = rfid.PICC_GetType(rfid.uid.sak);
  if (type == MFRC522::PICC_TYPE_MIFARE_1K || type == MFRC522::PICC_TYPE_MIFARE_4K) {
    bool term = false;
    for (int s = 1; s <= MAX_SECTORS && !term; s++) {
      if (!readSector(s, data, term)) { status = data.length() ? "PARTIAL" : "AUTH_FAIL"; break; }
    }
  } else {
    status = "UNSUPPORTED_TYPE";      // ex. telefon (ISO 14443-4) / Ultralight
  }
  rfid.PICC_HaltA();
  rfid.PCD_StopCrypto1();

  lastUid = uid; lastSent = millis();
  Serial.println("nfc uid=" + uid + " status=" + status + " bytes=" + String(data.length() / 2));
  Bridge.notify("nfc_card", uid, data, status);
}

// ======================================================================
volatile int bootStep = 0;           // diagnostic: ultimul pas din setup() atins (vezi hw_status)

void setup() {
  // Bridge primul: hw_status (provide normal, rulează în thread-ul Bridge) răspunde chiar dacă
  // un pas următor din setup() s-ar bloca — așa vedem de la Linux unde s-a oprit.
  Bridge.begin();
  Bridge.provide("hw_status", hw_status);
  Bridge.provide_safe("set_state", set_state);
  bootStep = 1;

  pinMode(PIN_LED_GREEN, OUTPUT);
  pinMode(PIN_LED_RED, OUTPUT);
  // SPI partajat: ambele CS pe HIGH (inactive) ÎNAINTE de orice transfer, ca niciun modul
  // să nu „asculte” traficul destinat celuilalt
  pinMode(PIN_RC522_SS, OUTPUT); digitalWrite(PIN_RC522_SS, HIGH);
  pinMode(PIN_TFT_CS, OUTPUT);   digitalWrite(PIN_TFT_CS, HIGH);
  bootStep = 2;

  servoInit();                       // bariera închisă
  bootStep = 3;

  SPI.begin();
  bootStep = 4;
  tft.init(240, 320);                // ST7789V 240x320; SPI la TFT_SPI_HZ (vezi GateTFT)
  tft.setRotation(1);                // landscape 320x240
  tftOk = true;
  // SPI.begin() (apelat și din tft.initAt) reaplică pinctrl-ul SPI2, care include spi2_nss_pb12:
  // D10 devine NSS hardware și ar selecta RC522 la FIECARE transfer, inclusiv cele pentru display.
  // Îl trecem înapoi pe GPIO, ca CS-ul RC522 să fie controlat doar de biblioteca MFRC522.
  pinMode(PIN_RC522_SS, OUTPUT);
  digitalWrite(PIN_RC522_SS, HIGH);
  bootStep = 5;

  rfid.PCD_Init();
  rfid.PCD_SetAntennaGain(MFRC522::RxGain_max);                // 48 dB: detecție la distanță mai mare
  rc522Version = rfid.PCD_ReadRegister(MFRC522::VersionReg);   // 0x91/0x92 = OK; 0x00/0xFF = necablat
  Serial.println("RC522 VersionReg=0x" + hex2(rc522Version));
  bootStep = 6;

  applyState(GS_IDLE, "");
  bootStep = 7;                      // setup complet
}

void loop() {
  if (pending) {
    // Siguranță: cât timp bariera e ridicată / coboară (ciclul SUCCESS), IDLE și SCANNING se amână
    // până se închide complet — nu tăiem cele 5 s de trecere. FRAUD / ERROR au efect imediat.
    bool barrierCycle = (state == GS_SUCCESS);
    bool deferrable = (pendingState == GS_IDLE || pendingState == GS_SCANNING);
    if (!(barrierCycle && deferrable)) {
      pending = false;
      applyState(pendingState, pendingText);
    }
  }
  animate();
  servoUpdate();
  pollRfid();
}
