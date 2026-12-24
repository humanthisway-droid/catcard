import { cookies } from "next/headers";
import StaffClient from "@/components/StaffClient";
import { STAFF_COOKIE_NAME, isStaffSessionValid } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function StaffPage() {
  const cookieStore = await cookies();
  const token = cookieStore.get(STAFF_COOKIE_NAME)?.value;
  const initiallyAuthenticated = isStaffSessionValid(token);

  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-10">
      <StaffClient initiallyAuthenticated={initiallyAuthenticated} />
    </main>
  );
}
