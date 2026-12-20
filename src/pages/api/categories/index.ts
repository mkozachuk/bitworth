import type { APIRoute } from "astro";
import { createClient } from "@/lib/supabase";
import { serverError } from "@/lib/api-error";

interface ErrorShape {
  error: { code: string; message: string; context?: unknown };
}

export const GET: APIRoute = async ({ request, cookies }) => {
  const supabase = createClient(request.headers, cookies);
  if (!supabase) {
    return new Response(
      JSON.stringify({ error: { code: "UNAUTHORIZED", message: "Not authenticated" } } satisfies ErrorShape),
      {
        status: 401,
        headers: { "Content-Type": "application/json" },
      },
    );
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return new Response(
      JSON.stringify({ error: { code: "UNAUTHORIZED", message: "Not authenticated" } } satisfies ErrorShape),
      {
        status: 401,
        headers: { "Content-Type": "application/json" },
      },
    );
  }

  const { data, error } = await supabase
    .from("asset_categories")
    .select("*")
    .order("is_liability", { ascending: true })
    .order("display_order", { ascending: true });

  if (error) {
    return serverError("FETCH_FAILED", error, "categories GET");
  }

  return new Response(JSON.stringify({ data }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
};
