import Flutter
import UIKit

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate {
  private var privacyViews: [ObjectIdentifier: UIView] = [:]

  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    // App-switcher privacy: blur every window of a scene before iOS takes its snapshot, and
    // remove the blur when the scene is active again. Observers avoid depending on which
    // scene-delegate methods FlutterSceneDelegate overrides.
    let center = NotificationCenter.default
    center.addObserver(
      self, selector: #selector(sceneWillDeactivate(_:)),
      name: UIScene.willDeactivateNotification, object: nil)
    center.addObserver(
      self, selector: #selector(sceneDidActivate(_:)),
      name: UIScene.didActivateNotification, object: nil)
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  func didInitializeImplicitFlutterEngine(_ engineBridge: FlutterImplicitEngineBridge) {
    GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)
  }

  @objc private func sceneWillDeactivate(_ note: Notification) {
    guard let scene = note.object as? UIWindowScene else { return }
    for window in scene.windows where privacyViews[ObjectIdentifier(window)] == nil {
      let blur = UIVisualEffectView(effect: UIBlurEffect(style: .systemThickMaterial))
      blur.frame = window.bounds
      blur.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      window.addSubview(blur)
      privacyViews[ObjectIdentifier(window)] = blur
    }
  }

  @objc private func sceneDidActivate(_ note: Notification) {
    guard let scene = note.object as? UIWindowScene else { return }
    for window in scene.windows {
      privacyViews.removeValue(forKey: ObjectIdentifier(window))?.removeFromSuperview()
    }
  }
}
