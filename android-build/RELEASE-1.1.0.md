# SaldoZa 1.1.0 для RuStore

- Идентификатор приложения: `app.saldoza.budget`.
- Android-версия: `1.1.0`, код `2`. Проверь доступность кода в консоли RuStore до подписи. Если код занят черновиком или предыдущей загрузкой, обнови `android-version.json` и пересобери APK.
- Исходная опубликованная версия: `1.0.0 (1)`.
- Release APK создаётся без подписи. Оригинальный ключ остаётся у владельца.

## Воспроизводимая сборка

В GitHub Actions открой **SaldoZa unsigned release** для ветки `release/1.1.0-stable`. Рабочий процесс устанавливает зависимости из lock-файла, запускает проверки и возвращает APK и `SHA256SUMS.txt` в артефакте `saldoza-release-unsigned`. При сборке локально используй JDK 21, Node.js 22, Android SDK 35 и Build Tools 35.0.0.

```bash
cd android-build
npm ci
npm run prepare:web
npx --no-install cap add android   # только если каталога android ещё нет
npx --no-install cap sync android
node apply-version.mjs
node harden-android.mjs
(cd android && ./gradlew assembleRelease lintRelease)
```

## Подпись и проверка

1. Сверь SHA-256 APK с `SHA256SUMS.txt`. На Windows используй `Get-FileHash -Algorithm SHA256`.
2. Выполни `apksigner verify --verbose --print-certs` для оригинального APK 1.0.0. Если исходного файла нет, получи подтверждённый отпечаток сертификата опубликованной сборки из доверенного источника.
3. На компьютере с оригинальным `saldoza-release.p12` выполни команды ниже из Android SDK Build Tools 35.0.0 или новее. Если APK уже выровнен, достаточно проверки `zipalign -c -P 16 4`. Инструменты сами запросят пароль. Для списка alias используй `keytool -list -storetype PKCS12 -keystore saldoza-release.p12`.

```text
zipalign -P 16 -f 4 SaldoZa-1.1.0-2-unsigned.apk SaldoZa-1.1.0-2-aligned.apk
apksigner sign --ks saldoza-release.p12 --ks-type PKCS12 --ks-key-alias ORIGINAL_ALIAS --out SaldoZa-1.1.0-2-signed.apk SaldoZa-1.1.0-2-aligned.apk
apksigner verify --verbose --print-certs SaldoZa-1.1.0-2-signed.apk
aapt dump badging SaldoZa-1.1.0-2-signed.apk
```

4. Остановись при несовпадении SHA-256 сертификатов или при ошибке проверки. Сверь идентификатор приложения и версии.
5. На отдельном устройстве сохрани копию тестового бюджета из официальной 1.0.0. Установи подписанное обновление поверх старого APK командой `adb install -r SaldoZa-1.1.0-2-signed.apk`. Сверь историю, балансы, конверты, настройки и напоминания. Проверь запуск без сети, камеру, выбор скриншота и резервное копирование.
