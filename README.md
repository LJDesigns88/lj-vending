# LJ Card Vending location finder

A phone-friendly tracker for vending machine locations: ranked spots, a map, visit routes, a sales log and a growth calculator.

This site holds no spots, contacts or notes. Each phone loads those from a private data file and keeps them in its own browser storage.

## Put it online with GitHub Pages

1. On github.com, create a new **public** repository (for example `lj-vending`).
2. On the new repository's page, choose **uploading an existing file**, drag in every file from this folder, and commit.
3. Go to **Settings > Pages**. Under "Build and deployment", set Source to **Deploy from a branch**, pick **main** and **/ (root)**, and save.
4. After a minute or two the app is at `https://YOUR-USERNAME.github.io/lj-vending/`.

## Put it on a phone

1. Open the address in Safari, tap Share, then **Add to Home Screen**.
2. Open the app, tap **Restore from a file**, and choose your data file.

Do not upload the data file to GitHub. Anyone can read a public repository.

## Updating

- **The app:** upload the new files to the same repository with Add file > Upload files. Files with the same name are replaced. Reload the app after a minute or two.
- **Your data:** in the app, go to Tools > Add an update file and choose the newer data file. It adds new spots, next steps and research, and keeps the notes already on the phone.

## Moving data between phones

Tools > Back up saves a file. Send it to the other phone and use Restore there. Restore replaces what is on that phone.

Map tiles come from OpenStreetMap and need an internet connection. The map library is Leaflet (BSD 2-Clause).
