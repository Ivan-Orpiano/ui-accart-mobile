# AcCart mobile

AcCart for Android and iOS uses React Native, [Expo SDK 58](https://docs.expo.dev/versions/v58.0.0/), TypeScript and [Expo Router](https://docs.expo.dev/router/introduction/). It uses the AcCart website's Spring services for accounts, settings and checkout.

<img src="preview/home.png" width="300" alt="AcCart at phone width, showing the search bar, categories, Cotton shirt and Canvas bag" />

## Run locally

Use Node 24 and npm in `accart-mobile`. Run `npm install` after cloning. Products and cart work without the backend. For sign-in, settings and checkout, start the same integrated Auth, Settings and Checkout services as the website. An isolated alternative is described under [Test with local services](#test-with-local-services).

**Terminal 1** runs a local adapter for the website APIs.

```powershell
npm run gateway
```

**Terminal 2** starts the mobile project.

```powershell
npm start
```

- For a local browser preview use `npm run web -- --port 8081` in terminal 2 and open [localhost on port 8081](http://localhost:8081). Use the same hostname for the app and gateway so the auth cookie works.
- For Android, connect a USB debugging device or start an emulator. Use the following in terminal 2 with an SDK 58 compatible development client. Forwarding lets the device reach the computer's loopback interfaces.
- For an iOS simulator on macOS, use `npm run ios` on the host running the gateway. Physical iOS devices require a reachable HTTPS service implementing the mobile session protocol described below.

```powershell
adb reverse tcp:8787 tcp:8787
adb reverse tcp:8081 tcp:8081
npx expo start --localhost --port 8081
```

### Connect the website services

The gateway reads process environment variables when it starts. The defaults match the website's Vite targets. Override them in terminal 1 as needed. For example, the checkout Docker Compose default uses 8082, so run `$env:ACCART_CHECKOUT_TARGET='http://127.0.0.1:8082'` before starting the gateway if using that port.

| Process variable | Default | Purpose |
| --- | --- | --- |
| `ACCART_AUTH_TARGET` | `http://127.0.0.1:18081` | Integrated Auth in the setting-service stack, including settings identity |
| `ACCART_SETTINGS_TARGET` | `http://127.0.0.1:8083` | Profile, addresses, security and preferences |
| `ACCART_CHECKOUT_TARGET` | `http://127.0.0.1:18082` | Checkout in its local Spring profile |
| `ACCART_WEB_ORIGIN` | `http://localhost:5173` | Origin recognized by Auth for refresh and sign-out |
| `ACCART_PREVIEW_ORIGIN` | `http://localhost:8081` | Allowed Expo browser preview |
| `ACCART_MOBILE_PORT` | `8787` | Local gateway port |
| `EXPO_PUBLIC_API_URL` | `http://localhost:8787` | Set in terminal 2 before starting Expo. Accepts forwarded loopback or an HTTPS origin without a path. |

The gateway binds to loopback. **Keep it local.** The local checkout profile trusts an owner header and must stay private. Use only the integrated Auth service for this setup. The standalone auth stack may lack the identity operation required for checkout.

## Features and API

| Area | What shoppers can do |
| --- | --- |
| Home and Shop | Browse campaigns, categories and collections, search by name, filter by availability, sort by price, view stock, savings and related products. |
| Cart | Adjust quantities, remove items, clear the cart and resume after closing the app. Only IDs and quantities are saved. The cart stays on this device after sign-out. |
| Access | Register, verify email, resend verification, sign in with an optional authenticator code, recover a password and return to checkout. |
| Account | Edit profile and contact details, manage addresses, view sessions, change passwords, set up two-factor authentication and sign out. Admins can view user statistics. |
| Settings | Choose a theme, manage marketing and analytics consent, read the privacy policy and request account deletion. Push preferences record consent only. |
| Checkout | Choose or enter a delivery address, save a cash-on-delivery checkout, see the server's totals, browse history and cancel a pending checkout. |

The [OpenAPI contract](storefront/mobile-spec/accart.openapi.json) lists all 39 website operations across Auth (8), Settings (27) and Checkout (4). The [gateway](server/gateway.mjs) uses this file to allow only the listed routes and methods. The [session client](src/api/client.ts) coordinates authentication and shares in-flight refresh requests. The [HTTP transport](src/api/http.ts) handles timeouts and converts server responses to [field errors](src/api/errors.ts). A protected read can retry once for the same account. Writes require explicit resubmission.

The catalog matches the website. Only Cotton shirt (₱299.95) and Canvas bag (₱150.00) are eligible for checkout. The other 20 items are USD previews. Confirmation saves a pending checkout. It does not charge a customer or place an order. If a save times out, check history before trying again.

Run `npm run sync:store` after changing the website catalog, assets, pricing rules, validation or API contract. This refreshes the bundled files under `storefront/` from `../accart`. Pass a different source directory with `npm run sync:store -- <path>`. Review changes and rerun tests before shipping updated data. Browsing and cart storage are local, so cart contents do not sync with the website.

### Sessions and links

- The native client sends `X-Accart-Client: native`. The gateway keeps Auth's HttpOnly refresh cookie in memory. It returns a rotating opaque `X-Accart-Session` handle for [SecureStore](https://docs.expo.dev/versions/v58.0.0/sdk/securestore/). The app sends this handle on refresh and logout. Restarting the gateway requires native sign-in again. Access tokens stay in memory. The web preview uses a browser cookie.
- For checkout the gateway verifies the bearer with Auth's `/me` and `/settings/identity`, checks the shopper role and supplies the verified owner UUID itself. It checks the returned checkout owner before forwarding the response.
- Paste the latest email link or its 43-character token in the app. Native builds also handle `accartmobile://verify-email#token=…` and `accartmobile://reset-password#token=…`. Website emails may still point to the browser.
- Before public release, provide an HTTPS gateway with durable session handling, enforce identity in the deployed checkout service, configure verified mobile email links and test both native platforms. Keep credentials out of Expo public variables.

## Project structure

| Folder | Responsibility |
| --- | --- |
| [src/app](src/app) | Expo Router routes, layouts, route parameters and access checks. Keep screen implementations under features. |
| [src/features](src/features) | Screens, components, form hooks and business rules grouped by account, addresses, auth, cart, catalog, checkout, privacy and security. |
| [src/api](src/api) | Named, typed operations for each Spring service. [index.ts](src/api/index.ts) connects them to the configured client and native session storage. |
| [src/shared](src/shared) | Reusable UI, theme, transient messages, loading and submission hooks. |
| [server](server) | Local gateway. HTTP routing, native session handling and checkout ownership checks are separate modules. |
| [storefront](storefront) | Catalog, assets, helpers and API contract copied by `npm run sync:store`. Edit the originals in the website project. |
| [tests](tests) | Node regression tests, live service tests and the browser journey. |

### How to change checkout

1. Update [CheckoutScreen](src/features/checkout/CheckoutScreen.tsx) for layout and [CheckoutSummary](src/features/checkout/CheckoutSummary.tsx) for displayed totals.
2. Change address selection, submission and navigation in [useCheckout](src/features/checkout/useCheckout.ts). Change payload rules in [prepareCheckout](src/features/checkout/checkout.ts). Exercise those rules with [forms.test.mjs](tests/forms.test.mjs).
3. Change the backend method, path or response type in [api/checkout.ts](src/api/checkout.ts). Keep authentication and session retry behavior in the shared client.

The [root layout](src/app/_layout.tsx) installs independent account, theme, toast and cart providers. Components read only the state they use. The account provider clears private details on identity changes while the cart persists across sessions.

For a new read, pass a stable service method to [useQuery](src/shared/hooks/useQuery.ts), for example `useQuery(checkoutApi.list, page)`. Use [useTask](src/shared/hooks/useTask.ts) to prevent duplicate submissions and show request failures. ESLint checks imports across routes, shared UI, features and the API layer.

## Automated checks

```powershell
npx tsc --noEmit
npx expo lint
npm test
npx expo export --platform all
```

The export produces platform bundles and assets. A signed native build is a separate step.

## Test with local services

The PowerShell scripts expect Docker Desktop, local Compose configuration in `../../ecom-api-mservices/{setting-service,checkout-service}`, the prebuilt AcCart images listed in [accounts.yaml](tests/accounts.yaml) and [checkouts.yaml](tests/checkouts.yaml), and the MySQL and Mailpit images. If the application images are missing, run `docker compose build` from each service's directory using its existing development configuration.

The test projects use separate databases and Mailpit for email. Run the web export above with the default API URL first. The UI test uses installed Google Chrome through Playwright. Leave ports 8787 and 18781 free while it runs.

```powershell
powershell -NoProfile -File .\tests\stack.ps1 up
node --test tests/live.mjs
node tests/preview.mjs
```

The live test checks signup, email verification, native session rotation, profile, consent, addresses and checkout against Spring. The 390 × 844 browser test covers shopping through cancellation, role restrictions, settings, sign-out and search. It writes a home screenshot to `dist/home.png`.

For manual testing with these temporary accounts, open [Mailpit](http://localhost:28025) for verification links and start the gateway in a fresh terminal with the following overrides.

```powershell
$env:ACCART_AUTH_TARGET='http://127.0.0.1:28081'
$env:ACCART_SETTINGS_TARGET='http://127.0.0.1:28083'
$env:ACCART_CHECKOUT_TARGET='http://127.0.0.1:28082'
npm run gateway
```

When finished, stop the gateway and run the following to remove the isolated test containers and their disposable data.

```powershell
powershell -NoProfile -File .\tests\stack.ps1 down
```