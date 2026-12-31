## Downloads

| System | File |
| --- | --- |
| macOS (Apple silicon) | the `.dmg` file |
| Windows (64-bit) | the `.exe` installer |
| Debian or Ubuntu (x86-64) | the `.deb` package |
| Linux portable (x86-64) | the `.AppImage` file |

`SHA256SUMS.txt` lists the checksum of each file.

## These builds are not signed

The project does not yet sign its installers with an Apple Developer ID or a Windows code-signing certificate, so
your system warns you before the first start. Check the file's SHA-256 against `SHA256SUMS.txt` first.

- **macOS:** open the disk image and drag the app to Applications. Open the app once; macOS blocks it. Then open
  **System Settings → Privacy & Security**, choose **Open Anyway** and confirm.
- **Windows:** SmartScreen shows "Windows protected your PC". Choose **More info**, then **Run anyway**.
- On **Debian or Ubuntu**, install the verified package with `sudo apt install ./filename.deb`.
- For **portable Linux**, run `chmod +x ./filename.AppImage` and then `./filename.AppImage`. If the host blocks FUSE mounts, try `./filename.AppImage --appimage-extract-and-run`. Replace the example filenames with the exact names of your downloads.

On Windows and Linux, press **Alt** to show the app's menu (Help → Check for Updates is there).

## Your data

The desktop workspace is stored in your user profile. Data requests go to the
providers you use. An online model can receive your question and the research
context included with it. Review provider permissions before connecting accounts
or sending private material. You can start a session without credentials.
Published builds can check GitHub for updates daily. To turn this off, go to
**Help → Check for Updates**. Updates are installed manually.

## What changed

See the commits since the previous release.
