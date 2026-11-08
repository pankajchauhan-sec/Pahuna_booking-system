# Pahuna for Android and iOS

A thin Capacitor shell. The app holds no hotel data of its own. Its first screen (`www/index.html`) finds the hotel's Pahuna and opens it:

- **Scan the pairing QR.** The owner shows it in Staff & access → Pair phone. It carries the address (the offline PC's Wi-Fi address, or `<hotel>.cynatech.in`) and signs the person in at once (D-54).
- **Or type the address.** `192.168.1.20:8080` (offline PC) or `pineridge.cynatech.in`.

The address is remembered, so next time the app opens the hotel straight away. Housekeepers get "My work"; desk staff get the desk. It is the same web app as on the PC, so there is nothing separate to keep up to date.

## Build (needs a Mac for iOS, and the store accounts in D-15)

```bash
cd apps/mobile
npx @capacitor/cli@7.4.3 add android     # once; makes ./android (Android Studio)
npx @capacitor/cli@7.4.3 add ios         # once, on a Mac; makes ./ios (Xcode)
npx @capacitor/cli@7.4.3 sync            # after changing www/ or this config
```

Before the first store build:

- **Icons and splash.** Use the Doorway-P monogram (D-28).
- **Android, plain HTTP on the hotel Wi-Fi.** `server.cleartext: true` lets the app reach `http://192.168.x.x:8080`. Keep the cloud on HTTPS.
- **iOS, the same.** In `ios/App/App/Info.plist`, add `NSAppTransportSecurity → NSAllowsLocalNetworking = YES` (local addresses only, not arbitrary HTTP). Also add `NSLocalNetworkUsageDescription` ("Pahuna connects to your hotel's computer on this Wi-Fi") and `NSCameraUsageDescription` ("Scan the pairing QR and ID cards").
- **Camera for QR scanning.** Android WebView supports `BarcodeDetector`. iOS WebKit doesn't yet, so the iOS build adds `@capacitor-mlkit/barcode-scanning`, or staff type the address.

## Why a shell and not a bundled copy of the app

The offline PC and the cloud already serve the right version of the screens for their database. Loading them from the hotel's own Pahuna means a phone can never run screens newer or older than its server, and no app-store review is needed to ship a fix.
