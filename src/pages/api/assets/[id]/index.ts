import type { APIRoute } from "astro";
import { createClient } from "@/lib/supabase";
import type { Tables } from "@/lib/database.types";
import type { PostgrestError } from "@supabase/supabase-js";
import { validateAssetFields } from "@/lib/asset-validation";

interface ErrorShape {
  error: { code: string; message: string; context?: unknown };
}

function validationError(message: string): Response {
  return new Response(JSON.stringify({ error: { code: "VALIDATION_ERROR", message } } satisfies ErrorShape), {
    status: 400,
    headers: { "Content-Type": "application/json" },
  });
}

export const PUT: APIRoute = async ({ params, request, cookies }) => {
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

  const id = params.id;
  if (!id) {
    return new Response(
      JSON.stringify({ error: { code: "MISSING_ID", message: "Asset ID is required" } } satisfies ErrorShape),
      {
        status: 400,
        headers: { "Content-Type": "application/json" },
      },
    );
  }

  const form = await request.formData();
  const show_on_chart = form.get("show_on_chart");

  const validation = validateAssetFields(form, "update");
  if (!validation.ok) return validationError(validation.message);
  const { values } = validation;

  if (values.category_id !== undefined) {
    const { data: categoryRow, error: categoryError }: { data: { id: string } | null; error: PostgrestError | null } =
      await supabase.from("asset_categories").select("id").eq("id", values.category_id).maybeSingle();
    if (categoryError) {
      return new Response(
        JSON.stringify({ error: { code: "FETCH_FAILED", message: categoryError.message } } satisfies ErrorShape),
        { status: 500, headers: { "Content-Type": "application/json" } },
      );
    }
    if (!categoryRow) return validationError("category_id does not exist");
  }

  // Only fields present in the form are written; an absent field is never touched.
  const updates: Record<string, unknown> = { ...values };
  // The hidden mirror in AssetForm makes this always present on submit, so
  // toggle-off ("false") is captured rather than omitted.
  if (show_on_chart !== null) updates.show_on_chart = show_on_chart === "true";

  // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
  const { data, error } = await supabase
    .from("assets")
    .update(updates)
    .eq("id", id)
    .eq("user_id", user.id)
    .select()
    .single();

  if (error) {
    return new Response(
      JSON.stringify({ error: { code: "UPDATE_FAILED", message: error.message } } satisfies ErrorShape),
      {
        status: 500,
        headers: { "Content-Type": "application/json" },
      },
    );
  }

  if (!data) {
    return new Response(
      JSON.stringify({ error: { code: "NOT_FOUND", message: "Asset not found" } } satisfies ErrorShape),
      {
        status: 404,
        headers: { "Content-Type": "application/json" },
      },
    );
  }

  return new Response(JSON.stringify({ data: data as Tables<"assets"> }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
};

export const DELETE: APIRoute = async ({ params, request, cookies }) => {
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

  const id = params.id;
  if (!id) {
    return new Response(
      JSON.stringify({ error: { code: "MISSING_ID", message: "Asset ID is required" } } satisfies ErrorShape),
      {
        status: 400,
        headers: { "Content-Type": "application/json" },
      },
    );
  }

  const { data, error }: { data: Tables<"assets"> | null; error: null | PostgrestError } = await supabase
    .from("assets")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id)
    .select()
    .single();

  if (error) {
    return new Response(
      JSON.stringify({ error: { code: "DELETE_FAILED", message: error.message } } satisfies ErrorShape),
      {
        status: 500,
        headers: { "Content-Type": "application/json" },
      },
    );
  }

  if (!data) {
    return new Response(
      JSON.stringify({ error: { code: "NOT_FOUND", message: "Asset not found" } } satisfies ErrorShape),
      {
        status: 404,
        headers: { "Content-Type": "application/json" },
      },
    );
  }

  return new Response(JSON.stringify({ data }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
};
