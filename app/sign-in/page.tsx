import { AuthPage } from "@/components/stockwell/auth-page";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { getAuth } from "@/lib/stockwell/auth";
export const dynamic = "force-dynamic";

export default async function Page() {
  const session = await getAuth().api.getSession({
    headers: await headers(),
    query: { disableCookieCache: true },
  });
  if (session) redirect("/");
  return <AuthPage />;
}
