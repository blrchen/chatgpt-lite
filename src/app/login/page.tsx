import { sanitizeNextPath } from '@/server/auth/require-auth'

import { LoginForm } from './login-form'

export const dynamic = 'force-dynamic'

type LoginPageProps = {
  searchParams: Promise<{ next?: string; error?: string }>
}

export default async function LoginPage({ searchParams }: LoginPageProps): Promise<React.JSX.Element> {
  const params = await searchParams
  const nextPath = sanitizeNextPath(params.next)

  return <LoginForm nextPath={nextPath} initialError={params.error} />
}
