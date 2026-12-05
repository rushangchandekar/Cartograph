import { createBrowserClient, createServerClient, isBrowser } from "@supabase/ssr";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;

let browserClient: ReturnType<typeof createBrowserClient> | null = null;

export function getSupabaseBrowserClient() {
  if (!isBrowser()) {
    throw new Error("getSupabaseBrowserClient called on server");
  }
  if (!browserClient) {
    browserClient = createBrowserClient(supabaseUrl, supabaseKey);
  }
  return browserClient;
}

export async function getSupabaseServerClient() {
  const { cookies } = await import("next/headers");
  const cookieStore = await cookies();
  return createServerClient(supabaseUrl, supabaseKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, options)
          );
        } catch {
          // Ignored in Server Components
        }
      },
    },
  });
}

export async function getSupabaseClientWithToken() {
  const { auth } = await import("@clerk/nextjs/server");
  const { getToken } = await auth();

  let token: string | null = null;

  try {
    token = await getToken({ template: "supabase" });
  } catch (error) {
    // Template might not be configured, or user not in org
    console.warn("Failed to get Supabase token:", error);
  }

  const { cookies } = await import("next/headers");
  const cookieStore = await cookies();

  const clientConfig: Parameters<typeof createServerClient>[2] = {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, options)
          );
        } catch {
          // Ignored in Server Components
        }
      },
    },
  };

  if (token) {
    clientConfig.global = {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    };
  }

  return createServerClient(supabaseUrl, supabaseKey, clientConfig);
}