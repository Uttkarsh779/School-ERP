import type { BaseQueryApi } from "@reduxjs/toolkit/query";
import type { FetchArgs } from "@reduxjs/toolkit/query";
import { fetchBaseQuery } from "@reduxjs/toolkit/query/react";
import type { RootState } from "../store";
import { resetTokens, setTokens } from "../reducers/authReducer";

// In development the backend URL is "localhost". Opened from another device:
//  - on the Wi-Fi (http://192.168.x.x:5173) -> the same computer's backend on port 5000;
//  - through a tunnel (ngrok) -> same origin "/api", which the Vite dev proxy forwards.
// Production URLs (not localhost) are used as they are.
const resolveBackendUrl = () => {
  const configured = String(import.meta.env.VITE_BACKEND_SERVER ?? "");
  const isLocal = /\/\/(localhost|127\.0\.0\.1)(?=[:/])/.test(configured);
  if (!isLocal || typeof window === "undefined") return configured;
  const host = window.location.hostname;
  if (host === "localhost" || host === "127.0.0.1") return configured;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return configured.replace(/\/\/(localhost|127\.0\.0\.1)(?=[:/])/, `//${host}`);
  return `${window.location.origin}/`;
};
// const backendUrl = resolveBackendUrl();

// const baseQuery = fetchBaseQuery({
//   baseUrl: backendUrl + "api/",



const backendUrl = resolveBackendUrl();

const normalizedBackendUrl = backendUrl.replace(/\/+$/, "");

const baseQuery = fetchBaseQuery({
  baseUrl: `${normalizedBackendUrl}/api/`,
  credentials: "include",




  prepareHeaders: (headers, { getState }) => {
    // A request that brings its own Authorization (the token refresh sends the refresh
    // token) must keep it — overwriting it with the access token made every refresh fail.
    if (headers.has("Authorization")) return headers;
    const state = getState() as RootState;
    const token = state.auth.accessToken || localStorage.getItem("accessToken");
    if (token) {
      headers.set("Authorization", `Bearer ${token}`);
    }
    return headers;
  },
});

const endSession = (api: BaseQueryApi) => {
  api.dispatch(resetTokens());
  localStorage.removeItem("accessToken");
  localStorage.removeItem("refreshToken");
};

// One refresh at a time: requests that fail together wait for the same refresh.
let refreshing: Promise<boolean> | null = null;

const refreshSession = async (api: BaseQueryApi, extraOptions: object): Promise<boolean> => {
  const state = api.getState() as RootState;
  const refreshToken = state.auth.refreshToken || localStorage.getItem("refreshToken");
  if (!refreshToken) return false;

  const refreshResult = await baseQuery(
    { url: "users/ref-token", method: "GET", headers: { Authorization: `Bearer ${refreshToken}` } },
    api,
    extraOptions
  );
  const data = refreshResult?.data as { accessToken: string; refreshToken: string; user?: Partial<IUser> } | undefined;
  if (!data?.accessToken) return false;

  // The server sends the account as it is now, so a changed role (e.g. made Principal) applies.
  const user = state.auth.user && data.user?.role ? { ...state.auth.user, role: data.user.role } : state.auth.user;
  api.dispatch(setTokens({ accessToken: data.accessToken, refreshToken: data.refreshToken, user }));
  localStorage.setItem("accessToken", data.accessToken);
  localStorage.setItem("refreshToken", data.refreshToken);
  return true;
};

const urlOf = (args: string | FetchArgs) => (typeof args === "string" ? args : args.url) ?? "";

// Every failure reaches the screens as { data: { message } } with words a person can use, so a
// browser error ("TypeError: Failed to fetch") or a proxy's HTML page is never shown.
const SERVER_DOWN = "Can't reach the server. Check your connection and try again.";
const SERVER_ERROR = "Something went wrong on the server. Please try again.";

const friendlyError = (error: any) => {
  if (typeof error.status === "string" && error.status !== "PARSING_ERROR") return { ...error, error: SERVER_DOWN, data: { message: SERVER_DOWN } };
  if (typeof error.data === "object" && error.data !== null) return error;
  // A text response: our own JSON read as text by a download, or someone else's error page.
  let message = SERVER_ERROR;
  try {
    const parsed = JSON.parse(String(error.data));
    if (typeof parsed?.message === "string") message = parsed.message;
  } catch {
    // Not ours; keep the general message.
  }
  return { status: error.originalStatus ?? error.status, data: { message } };
};

// 401 = the session is missing/expired: refresh once and retry; end the session only if the
// refresh fails. 403 = signed in but not allowed to do this — just an error, never a logout.
export const baseQueryWithReauth = async (
  args: string | FetchArgs,
  api: BaseQueryApi,
  extraOptions: object
) => {
  let result = await baseQuery(args, api, extraOptions);
  const isAuthCall = urlOf(args).startsWith("users/login") || urlOf(args).startsWith("users/ref-token");

  if (result.error?.status === 401 && !isAuthCall) {
    refreshing ??= refreshSession(api, extraOptions).finally(() => {
      refreshing = null;
    });
    if (await refreshing) {
      result = await baseQuery(args, api, extraOptions);
    } else {
      endSession(api);
    }
  }

  if (result.error) result = { ...result, error: friendlyError(result.error) };
  return result;
};
