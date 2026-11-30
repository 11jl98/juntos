import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

export async function registerInvitedUser(
  db: SupabaseClient,
  { token, email, password }: { token: string; email: string; password: string },
) {
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const { data: invitation, error } = await db
    .from("invitations")
    .select("household_id")
    .eq("token_hash", tokenHash)
    .eq("email", email)
    .is("used_at", null)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();
  if (error) return { status: 503, error: "Não foi possível verificar o convite." };
  if (!invitation)
    return { status: 403, error: "Convite inválido, expirado ou para outro e-mail." };

  const { count, error: membersError } = await db
    .from("household_members")
    .select("user_id", { count: "exact", head: true })
    .eq("household_id", invitation.household_id);
  if (membersError || count === null)
    return { status: 503, error: "Não foi possível verificar o espaço." };
  if (count >= 2) return { status: 403, error: "O espaço já tem dois membros." };

  const { error: createError } = await db.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (createError)
    return { status: 400, error: "Não foi possível criar a conta. Se ela já existir, entre com sua senha." };
  return { status: 200 };
}