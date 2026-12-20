# Firebase setup for Chess Repertoire sync

A separate Firebase project for this app (not the workout tracker's), on the
free Spark plan. About 10 minutes.

## 1. Create the project
1. https://console.firebase.google.com → **Add project**. Name: e.g.
   `chess-repertoire`. Google Analytics: not needed (off).

## 2. Sign-in
1. **Build → Authentication → Get started**.
2. **Sign-in method → Google → Enable**, choose the support email, **Save**.
3. **Settings → Authorized domains → Add domain**: `guymeir8.github.io`
   (`localhost` is there already).

## 3. Database
1. **Build → Firestore Database → Create database**.
2. Location: any nearby region (e.g. `eur3` or `europe-west1`); it cannot be
   changed later. Start in **production mode**.
3. **Rules** tab: until the first sign-in, leave the default rules (they
   refuse everyone). After signing in once in the app, copy your **User UID**
   (Authentication → Users), put it in place of `OWNER_UID` in
   `firestore.rules`, paste that into the Rules tab, then **Publish**. Only
   that account can then use the project.

## 4. Web app (website and desktop app)
1. **Project settings (gear) → General → Your apps → Web (</>)**. Nickname:
   `Chess Repertoire web`. No Firebase Hosting.
2. Copy the `firebaseConfig = { ... }` block it shows and send it to Guy.
   These values only identify the project; they are not secret (the rules
   protect the data).

## 5. Android app
1. **Project settings → General → Your apps → Add app → Android**.
2. Android package name: `com.chessrepertoire.app`
3. App nickname: `Chess Repertoire Android`
4. **SHA-1 certificate fingerprint**: Guy gets it by running (it asks for the
   signing key's password, which only Guy types):

   ```
   & "C:\Program Files\Android\Android Studio\jbr\bin\keytool.exe" -list -v -keystore "$env:USERPROFILE\SigningCodes\ChessRepertoireSigning\chessrep-release.p12" -alias chessrep
   ```

   Copy the line starting with `SHA1:` (also add the `SHA-256:` line under
   Project settings → Your apps → Android → Add fingerprint).
5. **Register app**, then **Download google-services.json** and send that file
   to Guy (it is not secret either). Skip the remaining SDK steps; they are
   done in the code.
