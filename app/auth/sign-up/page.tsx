import { OPEN_ACCESS } from '@/src/lib/subscription/open-access';
import type { Metadata } from 'next';
import dynamic from 'next/dynamic';
import { AuthCard, AuthHeader, AuthShell, AuthTitle } from '@/src/components/auth/AuthShell';
import { KheawBuddy } from '@/src/components/auth/KheawBuddy';
import { AuthDivider, AuthLink } from '@/src/components/auth/AuthControls';
import { ConfigurationRequired } from '@/src/components/auth/ConfigurationRequired';
import { SignUpForm } from '@/src/components/auth/SignUpForm';
import { isSupabaseConfigured } from '@/src/config/env/client';
import { getSafeReturnPath } from '@/src/lib/auth/paths';
import { getEnabledAuthProviders } from '@/src/lib/auth/providers';


/*
 * Loaded as its own chunk, and only requested when the provider is actually
 * enabled — so the Supabase browser client never ships to visitors who are
 * only ever shown the email form.
 */
const GoogleAuthButton = dynamic(() => import('@/src/components/auth/GoogleAuthButton').then((module) => module.GoogleAuthButton));

export const metadata: Metadata = { title: 'สร้างบัญชีใหม่' };

export default async function SignUpPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const next = getSafeReturnPath(typeof params.next === 'string' ? params.next : null);
  const providers = isSupabaseConfigured ? await getEnabledAuthProviders() : { google: false };

  return (
    <AuthShell>
      <AuthHeader compact />
      <KheawBuddy greeting="สวัสดี! มาเป็นเพื่อนกันนะ" delight="เย้! จะมีสมาชิกใหม่แล้ว" />
      <AuthCard>
        <AuthTitle title="สร้างบัญชีใหม่" description={OPEN_ACCESS ? 'สมัครฟรีแล้วใช้ได้ทุกฟีเจอร์ในช่วงเปิดตัว ไม่ต้องผูกบัตร' : 'สร้างบัญชีเพื่อเริ่มจัดการพอร์ตของคุณ'} />
        {!isSupabaseConfigured ? <ConfigurationRequired /> : (
          <>
            <SignUpForm next={next} />
            {providers.google ? (
              <>
                <AuthDivider />
                <GoogleAuthButton next={next} label="สร้างบัญชีด้วย Google" />
              </>
            ) : null}
            <p className="mt-5 flex flex-wrap items-center justify-center gap-1 text-sm" style={{ color: 'var(--auth-text-secondary)' }}>
              <span>มีบัญชีอยู่แล้ว?</span>
              <AuthLink href={`/auth/sign-in?next=${encodeURIComponent(next)}`}>เข้าสู่ระบบ</AuthLink>
            </p>
          </>
        )}
      </AuthCard>
    </AuthShell>
  );
}
