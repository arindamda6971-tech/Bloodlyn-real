import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "app.lovable.f2d1988f75ee4eff96a2c3ad823bf37d",
  appName: "BloodLyn",
  webDir: "dist",
  android: {
    allowMixedContent: false,
    backgroundColor: "#ffffff",
    webContentsDebuggingEnabled: false,
    captureInput: false,
    useLegacyBridge: false,
    buildOptions: {
      releaseType: "APK",
    },
  },
  plugins: {
    StatusBar: {
      overlaysWebView: true,
      style: "LIGHT",
      backgroundColor: "#00000000",
    },
    SplashScreen: {
      // The system splash shows the logo (styles.xml, splash_logo) from the tap on the
      // icon until index.html has painted the same logo and hides it. The duration must
      // not be 0: the plugin then does nothing at launch, the splash goes as soon as the
      // empty WebView draws, and the patient sees logo, white, logo. With launchAutoHide
      // off its length doesn't matter.
      launchShowDuration: 3000,
      launchAutoHide: false,
      launchFadeOutDuration: 200,
      backgroundColor: "#ffffff",
      androidSplashResourceName: "splash",
      androidScaleType: "CENTER_INSIDE",
      showSpinner: false,
      splashFullScreen: true,
      splashImmersive: true,
      layoutName: "launch_screen",
      useDialog: false,
    },
    LocalNotifications: {
      smallIcon: "ic_stat_bloodlyn",
      iconColor: "#0474DC",
      sound: "beep.wav",
    },
  },
};

export default config;
