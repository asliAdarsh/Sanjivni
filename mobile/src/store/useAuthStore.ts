import type { Session, User } from "@supabase/supabase-js";
import { create } from "zustand";

import { unregisterPushToken } from "../lib/pushNotifications";
import { isSupabaseConfigured, supabase } from "../lib/supabase";
import type { Profile, Skill, UserRole } from "../types";
import { useSettingsStore } from "./useSettingsStore";

interface SignUpInput {
  email: string;
  password: string;
  fullName: string;
  phone?: string;
  emergencyContact?: string;
  role: UserRole;
  assignedPcode?: string;
  skills?: Skill[];
}

interface AuthState {
  session: Session | null;
  user: User | null;
  profile: Profile | null;
  initializing: boolean;
  busy: boolean;
  error: string | null;
  sessionExpired: boolean;
  hydrate: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<boolean>;
  signUp: (input: SignUpInput) => Promise<{ ok: boolean; needsConfirmation: boolean }>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  updateProfile: (patch: Partial<Profile>) => Promise<boolean>;
  expireSession: () => Promise<void>;
  clearError: () => void;
}

let subscription: { unsubscribe: () => void } | null = null;
let suppressExpiryUntil = 0;
let fetchingProfile = false;

async function fetchProfile(userId: string): Promise<Profile | null> {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", userId)
    .maybeSingle();
  if (error) return null;
  const profile = (data as unknown as Profile) ?? null;
  if (profile) {
    const settings = useSettingsStore.getState();
    settings.setTheme(profile.theme_preference);
    if (settings.language !== profile.preferred_language) {
      settings.setLanguage(profile.preferred_language);
    }
    if (profile.demo_mode && profile.demo_lat !== null && profile.demo_lng !== null) {
      settings.setDemoLocation(profile.demo_lat, profile.demo_lng);
    }
  }
  return profile;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  session: null,
  user: null,
  profile: null,
  initializing: true,
  busy: false,
  error: null,
  sessionExpired: false,

  hydrate: async () => {
    if (!isSupabaseConfigured || !supabase) {
      set({ initializing: false, error: "errors.supabase_missing" });
      return;
    }
    const { data } = await supabase.auth.getSession();
    const session = data.session;
    set({ session, user: session?.user ?? null });
    if (session?.user) {
      fetchingProfile = true;
      const profile = await fetchProfile(session.user.id);
      fetchingProfile = false;
      set({ profile });
    }
    set({ initializing: false });

    if (!subscription) {
      subscription = supabase.auth.onAuthStateChange((event, next) => {
        if (event === "SIGNED_OUT" || !next) {
          const wasExpired = get().sessionExpired;
          set({
            session: null,
            user: null,
            profile: null,
            sessionExpired: wasExpired || (event === "SIGNED_OUT" && Date.now() > suppressExpiryUntil),
          });
          return;
        }
        set({ session: next, user: next.user, sessionExpired: false });
        if (!fetchingProfile) {
          void fetchProfile(next.user.id).then((profile) => {
            if (profile) set({ profile });
          });
        }
      }).data.subscription;
    }
  },

  signIn: async (email, password) => {
    if (!supabase) {
      set({ error: "errors.supabase_missing" });
      return false;
    }
    set({ busy: true, error: null });
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (error) {
        set({ error: error.message, busy: false });
        return false;
      }
      const profile = data.user ? await fetchProfile(data.user.id) : null;
      set({ session: data.session, user: data.user, profile, busy: false, sessionExpired: false });
      return true;
    } catch {
      set({ error: "errors.generic", busy: false });
      return false;
    }
  },

  signUp: async (input) => {
    if (!supabase) {
      set({ error: "errors.supabase_missing" });
      return { ok: false, needsConfirmation: false };
    }
    set({ busy: true, error: null });
    try {
      const { data, error } = await supabase.auth.signUp({
        email: input.email.trim(),
        password: input.password,
        options: {
          data: {
            full_name: input.fullName.trim(),
            phone: input.phone?.trim() ?? null,
            emergency_contact: input.emergencyContact?.trim() ?? null,
            role: input.role,
            assigned_pcode: input.assignedPcode?.trim() ?? null,
            skills: input.skills ?? [],
          },
        },
      });
      if (error) {
        set({ error: error.message, busy: false });
        return { ok: false, needsConfirmation: false };
      }
      if (data.session) {
        const profile = data.user ? await fetchProfile(data.user.id) : null;
        set({ session: data.session, user: data.user, profile, busy: false, sessionExpired: false });
        return { ok: true, needsConfirmation: false };
      }
      set({ busy: false });
      return { ok: true, needsConfirmation: true };
    } catch {
      set({ error: "errors.generic", busy: false });
      return { ok: false, needsConfirmation: false };
    }
  },

  signOut: async () => {
    await unregisterPushToken();
    suppressExpiryUntil = Date.now() + 5_000;
    set({ session: null, user: null, profile: null, error: null, sessionExpired: false });
    if (supabase) {
      try {
        await supabase.auth.signOut();
      } catch {
        // Local state is already cleared.
      }
    }
  },

  expireSession: async () => {
    await unregisterPushToken();
    set({
      session: null,
      user: null,
      profile: null,
      error: "auth.session_expired",
      sessionExpired: true,
    });
    if (supabase) {
      try {
        await supabase.auth.signOut({ scope: "local" });
      } catch {
        // Offline: the local session is already cleared and the guard redirects.
      }
    }
  },

  refreshProfile: async () => {
    const userId = get().user?.id;
    if (!userId) return;
    const profile = await fetchProfile(userId);
    if (profile) set({ profile });
  },

  updateProfile: async (patch) => {
    const userId = get().user?.id;
    if (!userId || !supabase) return false;
    set({ busy: true, error: null });
    const { error } = await supabase.from("profiles").update(patch).eq("id", userId);
    if (error) {
      set({ error: error.message, busy: false });
      return false;
    }
    const profile = await fetchProfile(userId);
    set({ profile, busy: false });
    return true;
  },

  clearError: () => set({ error: null }),
}));

export function requireProfile(): Profile {
  const profile = useAuthStore.getState().profile;
  if (!profile) throw new Error("profile_missing");
  return profile;
}

export function isStaffRole(role: UserRole | undefined): boolean {
  return role === "rescuer" || role === "camp_admin" || role === "planner";
}

export function canManageRole(role: UserRole | undefined): boolean {
  return role === "camp_admin" || role === "planner";
}

export function useIsStaff(): boolean {
  return useAuthStore((state) => isStaffRole(state.profile?.role));
}

