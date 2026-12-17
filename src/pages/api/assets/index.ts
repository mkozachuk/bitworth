import type { APIRoute } from "astro";
import { createClient } from "@/lib/supabase";
import { topSortOrder } from "@/lib/asset-order";
import type { Tables } from "@/lib/database.types";
import { validateAssetFields } from "@/lib/asset-validation";
import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";

interface ErrorShape {
  error: { code: string; message: string; context?: unknown };
}

function validationError(message: string): Response {
  return new Response(JSON.stringify({ error: { code: "VALIDATION_ERROR", message } } satisfies ErrorShape), {
    status: 400,
    headers: { "Content-Type": "application/json" },
  });
}

// Returns a Response when the category is unusable, or null when it exists.
async function checkCategoryExists(supabase: SupabaseClient, categoryId: string | undefined): Promise<Response | null> {
  const { data: categoryRow, error: categoryError }: { data: { id: string } | null; error: PostgrestError | null } =
    await supabase.from("asset_categories").select("id").eq("id", categoryId).maybeSingle();
  if (categoryError) {
    return new Response(
      JSON.stringify({ error: { code: "FETCH_FAILED", message: categoryError.message } } satisfies ErrorShape),
      { status: 500, headers: { "Content-Type": "application/json" } },
    );
  }
  if (!categoryRow) return validationError("category_id does not exist");
  return null;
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
    .from("assets")
    .select("*, category:asset_categories(*)")
    .eq("user_id", user.id)
    // `sort_order` alone is not a total order (two rows can share a value, and
    // every row shares 0 after restoring a pre-sort_order backup), so the
    // `created_at` tiebreak is required, not decorative.
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: false });

  if (error) {
    return new Response(
      JSON.stringify({ error: { code: "FETCH_FAILED", message: error.message } } satisfies ErrorShape),
      {
        status: 500,
        headers: { "Content-Type": "application/json" },
      },
    );
  }

  return new Response(
    JSON.stringify({ data: data as (Tables<"assets"> & { category: Tables<"asset_categories"> })[] }),
    {
      status: 200,
      headers: { "Content-Type": "application/json" },
    },
  );
};

export const POST: APIRoute = async ({ request, cookies }) => {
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

  const form = await request.formData();
  const show_on_chart = form.get("show_on_chart");

  const validation = validateAssetFields(form, "create");
  if (!validation.ok) return validationError(validation.message);
  const { values } = validation;

  const categoryResult = await checkCategoryExists(supabase, values.category_id);
  if (categoryResult) return categoryResult;

  // A new asset takes the top slot, preserving the newest-first feel the list
  // had before `sort_order` existed. A concurrent double-add can produce two
  // rows sharing the value; the `created_at DESC` tiebreak on every ordered
  // read keeps the order total, so no locking is needed here.
  const { data: topRows } = await supabase
    .from("assets")
    .select("sort_order")
    .eq("user_id", user.id)
    .order("sort_order", { ascending: true })
    .limit(1);
  const existingTop = Array.isArray(topRows)
    ? (topRows as { sort_order?: unknown }[])
        .map((row) => row.sort_order)
        .filter((value): value is number => typeof value === "number")
    : [];
  const sort_order = topSortOrder(existingTop);

  // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
  const { data, error } = await supabase
    .from("assets")
    .insert({
      name: values.name,
      amount: values.amount,
      currency: values.currency,
      category_id: values.category_id,
      notes: values.notes ?? null,
      crypto_symbol: values.crypto_symbol ?? null,
      metal_symbol: values.metal_symbol ?? null,
      quantity: values.quantity ?? null,
      show_on_chart: show_on_chart === "true",
      sort_order,
      user_id: user.id,
    })
    .select()
    .single();

  if (error) {
    return new Response(
      JSON.stringify({ error: { code: "INSERT_FAILED", message: error.message } } satisfies ErrorShape),
      {
        status: 500,
        headers: { "Content-Type": "application/json" },
      },
    );
  }

  return new Response(JSON.stringify({ data: data as Tables<"assets"> }), {
    status: 201,
    headers: { "Content-Type": "application/json" },
  });
};
