/** Native programs for other systems, and for the other kind of processor, stay out of a package. */
const otherPlatforms = (...names) => [
  ...names.map((name) => `!node_modules/onnxruntime-node/bin/napi-v6/${name}/**`),
  `!node_modules/onnxruntime-node/bin/napi-v6/*/${process.arch === "arm64" ? "x64" : "arm64"}/**`,
  `!node_modules/better-sqlite3/prebuilds/{${names.join(",")}${names.includes("linux") ? ",linuxmusl" : ""}}-*.node`,
];

module.exports = {
  appId: "app.godseye.preview",
  // AppImage refuses an apostrophe in file names.
  productName: process.platform === "linux" ? "Gods Eye Preview" : "God's Eye Preview",
  directories: { output: "out", buildResources: "assets" },
  // Node workers do not share Electron's ASAR resolver. Keep production
  // dependencies real files for both workers and native modules.
  asar: true,
  asarUnpack: ["node_modules/**/*"],
  npmRebuild: false,
  afterPack: require('./prepareSigningMetadata.cjs'),
  files: [
    "*.cjs",
    "package.json",
    "!backend/**",
    "!out/**",
    "!assets/**",
    "!prepareSigningMetadata.cjs",
    // A browser library: the app's windows carry their own copy, and the model worker runs the native one.
    "!node_modules/onnxruntime-web/**",
    // What the database was built from.
    "!node_modules/better-sqlite3/{deps,src}/**",
    // Source maps: nothing reads them, and stack traces already point at the built files (about 36 MiB).
    "!node_modules/**/*.map",
    // The trace viewer and recorder pages of the browser library; the app only launches a browser (about 4 MiB).
    "!node_modules/playwright-core/lib/vite/**",
  ],
  extraResources: [{ from: "backend", to: "backend", filter: ["**/*"] }],
  compression: "normal",
  // The app's text is English; the framework's other 218 language folders are about 48 MiB.
  electronLanguages: ["en", "en_GB"],
  artifactName: "GodsEye-Preview-${version}-${os}-${arch}.${ext}",
  mac: {
    files: [...otherPlatforms("linux", "win32"), "!node_modules/onnxruntime-node/**/libonnxruntime.*.*.*.dylib"],
    target: ["dmg"],
    category: "public.app-category.productivity",
    identity: "-",
    notarize: false,
    entitlements: "entitlements.mac.plist",
    entitlementsInherit: "entitlements.mac.plist",
    icon: "assets/icon.icns",
    extendInfo: {
      NSCameraUsageDescription:
        "God's Eye uses the camera only when you approve a capture feature.",
      NSMicrophoneUsageDescription:
        "God's Eye uses the microphone only when you approve a voice feature.",
      NSSpeechRecognitionUsageDescription:
        "God's Eye transcribes your dictation on this computer so you can review it before sending.",
      NSLocationUsageDescription:
        "God's Eye uses your location only when you request a local map view.",
      NSLocationWhenInUseUsageDescription:
        "God's Eye uses your location only when you request a local map view.",
    },
  },
  dmg: {
    title: "God's Eye Preview",
    background: "assets/installer@2x.png",
    window: { width: 640, height: 360 },
    iconSize: 72,
    iconTextSize: 12,
    contents: [
      { x: 155, y: 260, type: "file" },
      { x: 485, y: 260, type: "link", path: "/Applications" },
    ],
  },
  win: { files: otherPlatforms("linux", "darwin"), target: ["nsis"] },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
    deleteAppDataOnUninstall: false,
  },
  // The legacy AppImage runtime requires a separate libfuse.so.2 on the host.
  toolsets: { appimage: "1.0.3" },
  linux: {
    files: [...otherPlatforms("darwin", "win32"), "!node_modules/onnxruntime-node/**/*providers_{cuda,tensorrt}*"],
    target: ["AppImage", "deb"],
    category: "Utility",
    executableName: "gods-eye-preview",
    synopsis: "Live news, markets and research in one connected workspace",
    icon: "assets/icon.png",
  },
  appImage: { executableArgs: [] },
  deb: {
    packageName: "gods-eye-desktop-preview",
    maintainer: "Gods Eye Preview <ac595302-ctrl@users.noreply.github.com>",
    compression: "gz",
    depends: [
      "libgtk-3-0t64 | libgtk-3-0", "libasound2t64 | libasound2", "libgbm1",
      "libnotify4", "libnss3", "libxss1", "libxtst6", "xdg-utils",
      "libatspi2.0-0t64 | libatspi2.0-0", "libuuid1", "libsecret-1-0",
    ],
  },
};
