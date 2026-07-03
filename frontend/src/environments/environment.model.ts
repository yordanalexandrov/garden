export interface FrontendEnvironment {
  production: boolean;
  apiBaseUrl: string;
  supabaseAuthUrl: string;
  supabaseAnonKey: string;
  /**
   * Frontend-safe VAPID public key used only to create browser push
   * subscriptions. The VAPID private key is backend-only and must never appear
   * in frontend config.
   */
  vapidPublicKey: string;
}
