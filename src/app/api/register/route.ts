import { z } from "zod";
import { admin, failure, jsonBody, reply } from "@/lib/server";
import { registerInvitedUser } from "@/lib/invited-registration";

const schema = z.object({
  token: z.string().min(60).max(100),
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  password: z.string().min(8).max(72),
});

export async function POST(req: Request) {
  try {
    const registration = schema.parse(await jsonBody(req));
    const result = await registerInvitedUser(admin(), registration);
    return result.error
      ? reply({ error: result.error }, result.status)
      : reply({ ok: true });
  } catch (error) {
    return failure(error);
  }
}