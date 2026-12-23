# Authenticator

Two-factor sign-in codes for your accounts, kept on your computer. No account, no cloud sync, and backups go only where you put them. Authenticator is an app for [Solutions Hub](https://github.com/Project-Solutions-2026/Solutions-Hub).

![Authenticator in Solutions Hub](screenshot.png)

## Videos

How to use it (1 min 6 s):

https://github.com/user-attachments/assets/80c59568-dd1e-4ec3-b885-c3af3f22c39a

Promo (35 s):

https://github.com/user-attachments/assets/f6f87ecb-fa82-44d1-b85a-bf69e9bb7bf1

## Install it

You need Solutions Hub 0.3 or newer. In the hub, go to Home, Community app, Add from GitHub, and paste:

```
https://github.com/Project-Solutions-2026/Authenticator
```

## How to use it

**Add an account.** On the website, turn on two-factor sign-in and choose the authenticator app option. It shows a QR code. Then, in Authenticator, press Add account and either:

- take a screenshot of the QR code, save it, and choose it with Choose an image (Authenticator finds the QR code anywhere in the picture)
- paste the setup link (it starts with `otpauth://`), if the website gives one
- or choose Type it in and enter the secret key from the website's "Can't scan it?" option

The website will ask for a code to finish setting up. Click the account in Authenticator to copy its current code, then paste it in.

**Sign in.** When a website asks for your code, open Authenticator and click the account. The code is copied, ready to paste. The ring shows how many seconds the code has left. Codes turn red in their last 5 seconds, so if it's red, wait for the next one.

**Moving from Google Authenticator.** In Google Authenticator, choose Transfer accounts, then Export accounts. Take a screenshot of each QR code it shows and choose them here the same way. Every account in the code is added at once.

## Keep a backup

If you lose your codes, you can be locked out of your accounts. Press Backup, choose a password, and save the backup file somewhere safe, such as a USB stick. To restore it on another computer, install Authenticator, press Backup, choose the file and type the password. Accounts that are already there aren't added twice.

Also keep the recovery codes each website gives you when you turn on two-factor sign-in. They get you in if you ever lose both your computer and your backup.

## What it uses

- **Files:** only the ones you pick each time (screenshots to scan, backups to save or open).
- **Saved data:** your accounts, kept inside Solutions Hub and encrypted with your hub password.
- **Notifications:** a short note when accounts are added.
- **Internet:** none. It never sends anything anywhere.

## Good to know

- Codes are worked out from the secret key and your computer's clock. If a website refuses your codes, check that your date and time are set automatically.
- It supports time-based codes (TOTP) and counter-based codes (HOTP), with 6, 7 or 8 digits and SHA-1, SHA-256 or SHA-512, which covers almost every website.
- Turn on "Hide codes until I click them" under Backup, Settings, if people can see your screen.
- Before you delete an account in Authenticator, turn off two-factor sign-in on that website, or you could be locked out.

## How it works

- Codes follow the standard rules in RFC 6238 and RFC 4226, using the encryption built into the hub's web engine.
- Backup files are encrypted with AES-256-GCM, using a key made from your backup password with PBKDF2-SHA256 (600,000 rounds). The format is written out in [otp.js](otp.js).
- QR codes are read with [jsQR](https://github.com/cozmo/jsQR) by Cosmo Wolfe and Jefff Nelson, included as `jsQR.js` under the Apache 2.0 licence (see [jsQR-LICENSE.txt](jsQR-LICENSE.txt)).

## Licence

MIT. See [LICENSE](LICENSE). jsQR is under its own Apache 2.0 licence.
