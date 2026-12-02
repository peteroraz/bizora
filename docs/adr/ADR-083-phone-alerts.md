# ADR-083: Phone alerts for notifications (web push)

## Status

Accepted on 2 Dec 2026. Builds on ADR-016 (in-app notifications), ADR-015 (service worker) and ADR-080 (enquiries).

## Context

Notifications only show inside Bizora: the bell, checked every minute while the app is open. A storekeeper waiting for a sale to be paid, or an owner getting a storefront enquiry, does not see it until they open the app. Traders keep Bizora closed most of the day.

Browsers can show alerts from a website even when it is closed (web push), on Android and desktop, and on iPhone and iPad from iOS 16.4 when the app was added to the Home Screen.

## Decision

### What is sent
- Every in-app notification is also sent to the phones its person turned alerts on for. Same kinds, same wording, same people; no separate rules.
- An alert carries the notification id, the business name, the wording key, the sale number, who acted, the short summary (at most 300 characters) and the screen to open. Never amounts (ADR-016). It is encrypted for the phone, so the push service (Google, Apple, Mozilla, Microsoft) cannot read it.
- Alerts more than an hour late are not sent; the in-app list still has them. Push services keep an alert for the phone for up to 12 hours.
- Suspended people get none.

### When it is sent
- Notifications are written inside each action's transaction. Alerts go after it is saved: at the end of every change that worked, and when the bell asks for notifications, the API claims the notifications not yet handled (`notifications.pushed_at`, with `FOR UPDATE SKIP LOCKED`, 20 at a time) and sends them, together, with a 4-second limit each, before answering.
- Cloud Run gives the API no CPU between requests, so there is no timer or queue. Anything a request leaves behind goes with the next change or the next bell check (every minute on any open phone).
- Each notification is claimed once, so no phone gets the same alert twice. If the API stops between claiming and sending, that alert is lost; the in-app notification is not.
- Notifications from before this release are marked handled by migration 0061, so nobody gets old alerts.

### Phones
- **Notifications** has a card: **Turn on alerts** asks the phone's permission and saves its push address (`push_subscriptions`) for the person and business signed in. **Turn off alerts** removes it. On iPhone outside the Home Screen the card explains how to add Bizora first; when the browser blocks alerts it says where to allow them.
- Each time the app opens on a phone with alerts allowed, it tells the server again which person and business the phone is signed in to (a phone follows the business last opened on it) and hands the service worker the current wording.
- Signing out turns alerts off on that phone, here and on the server. A shop phone locking back to the staff list, or Shop mode, turns them off too; the card is not offered in Shop mode.
- At most 10 phones per person per business; an 11th replaces the oldest. A phone the push service says is gone (404/410) is forgotten.

### Safety
- The server posts to the address a phone gives it, so only the browsers' push services are accepted: `fcm.googleapis.com`, `android.googleapis.com`, `updates.push.services.mozilla.com`, `web.push.apple.com`, `*.notify.windows.com`, https only, no port or user name. Anything else is refused, so nobody can make the server call an address of their choosing.
- Push addresses work like passwords for that phone: never shown back, never logged (only the host, on failure).
- Only the person a phone belongs to can turn it off.

### Keys
- The VAPID private key is 32 random bytes made by Terraform (`random_bytes`, Secret Manager `bizora-vapid-private-key`, read only by the API). Any 32 bytes are a valid P-256 key except about 1 in 4 billion; then the API logs it and runs with alerts off. The API works out the public key and gives it to browsers.
- No key set: alerts are off, the card is hidden, and notifications are simply marked handled.
- Replacing the key stops alerts to every phone until each person opens the app again and turns them back on.

### Library
- `web-push` 4.0.0 (MPL-2.0, unmodified) does the encryption (aes128gcm) and the signed VAPID header. Its own dependencies are MIT, Apache-2.0, BSD and ISC.

## Consequences

- People see paid sales, enquiries and anything that needs them within seconds, without opening Bizora.
- A change that creates notifications waits for its alerts before answering: usually well under a second, at most about 4 seconds if a push service is slow.
- Alerts can show on the lock screen. The card says so, and the privacy notice explains the push services.
- When a browser replaces a phone's push address on its own, alerts to that phone stop until the app is next opened there.
- Tests: `push-alerts.test.ts` (keys and signing, accepted addresses, who gets what, late alerts, suspended people, forgotten phones, moving and turning off, the 10-phone limit, alerts not set up); e2e `phone-alerts.e2e.ts` (turning on and off) and `phone-alert-shown.e2e.ts` (the service worker shows the alert in the app's wording and opens the right screen).
