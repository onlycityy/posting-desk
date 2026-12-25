# Put Scene Recorder on your iPhone

You need your Mac, your iPhone (iOS 17 or later) and a cable. Set aside about an hour the first time, because Xcode is a big download. After that it takes a couple of minutes.

## 1. Get Xcode

1. On your Mac, open the App Store, search for **Xcode**, and install it. It's free.
2. If the App Store says your Mac needs a newer macOS, update in System Settings > General > Software Update first.
3. Open Xcode once. If it asks which platforms to download, choose **iOS**, and let it finish.

## 2. Add your Apple account

1. In Xcode's menu, open **Xcode > Settings**, then the accounts section (**Apple Accounts**).
2. Click **+**, choose Apple Account, and sign in with the one you use on your iPhone. You don't need to pay for anything.

## 3. Open the app's project

1. Unzip **Scene Recorder.zip** and keep the folder somewhere permanent, such as Documents.
2. Double-click **SceneRecorder.xcodeproj**.
3. In the left sidebar, click the blue **SceneRecorder** icon at the top. Then click **Signing & Capabilities**.
4. Next to **Team**, choose your name. It will say "Personal Team".
5. If a red message says the bundle identifier isn't available, add a few letters to the end of **Bundle Identifier** and press Return. Don't change it again later, or your phone will treat it as a different app.

## 4. Put it on your phone

1. Connect your iPhone with the cable, unlock it, and tap **Trust**.
2. At the top of the Xcode window, click the device name and choose your iPhone.
3. Press the **play button** at the top left.
4. If Xcode says Developer Mode is off: on your iPhone, open Settings > Privacy & Security > **Developer Mode**, turn it on, and let the phone restart. Then press play again.
5. If your phone says "Untrusted Developer": open Settings > General > **VPN & Device Management**, tap your Apple account, and tap **Trust**. Then open Scene Recorder.
6. Allow the camera and microphone when it asks.

## Every 7 days

With a free account the app stops opening after 7 days. Connect your phone, open the project, and press play again.
Your scripts and recordings stay on the phone. **Don't delete the app first**, because deleting it also deletes them.
