import SwiftUI

@main
struct SMILEApp: App {
    @StateObject private var api = APIClient.shared
    @AppStorage(SmileThemeMode.storageKey) private var themeModeRaw: String = SmileThemeMode.system.rawValue

    private var themeMode: SmileThemeMode {
        SmileThemeMode.fromStorageValue(themeModeRaw)
    }

    var body: some Scene {
        WindowGroup {
            Group {
                if api.isAuthenticated, let user = api.currentUser {
                    if user.mustChangePassword == true {
                        ForcePasswordChangeView(user: user)
                            .environmentObject(api)
                    } else {
                        MainTabView(user: user)
                            .environmentObject(api)
                    }
                } else {
                    LoginView()
                        .environmentObject(api)
                }
            }
            .preferredColorScheme(themeMode.colorScheme)
            .task {
                await api.checkSession()
            }
        }
    }
}
