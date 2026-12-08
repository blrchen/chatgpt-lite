'use client'

import { useState, type FormEvent } from 'react'
import { AppButton } from '@/components/common/app-button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Lock } from 'lucide-react'

interface LoginFormProps {
  nextPath: string
  initialError?: string
}

function getInitialErrorMessage(code?: string): string | null {
  if (code === 'auth_not_configured') {
    return 'מנגנון ההזדהות אינו מוגדר בשרת. יש להגדיר AUTH_MODE=local, סיסמה ומפתח סשן בסביבת הריצה.'
  }
  return null
}

export function LoginForm({ nextPath, initialError }: LoginFormProps): React.JSX.Element {
  const [password, setPassword] = useState('')
  const [errorMessage, setErrorMessage] = useState<string | null>(() =>
    getInitialErrorMessage(initialError)
  )
  const [isSubmitting, setIsSubmitting] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!password || isSubmitting) {
      return
    }

    setIsSubmitting(true)
    setErrorMessage(null)

    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ password })
      })

      if (response.ok) {
        window.location.assign(nextPath)
        return
      }

      if (response.status === 429) {
        setErrorMessage('בוצעו יותר מדי ניסיונות כניסה. נא להמתין ולנסות שוב מאוחר יותר.')
        return
      }

      if (response.status === 503) {
        setErrorMessage('מנגנון ההזדהות אינו מוגדר בשרת.')
        return
      }

      if (response.status === 401) {
        setErrorMessage('הסיסמה שהוזנה שגויה.')
        return
      }

      setErrorMessage('אירעה שגיאה בהתחברות. נא לנסות שוב.')
    } catch {
      setErrorMessage('שגיאת תקשורת מול השרת. נא לנסות שוב.')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div
      dir="rtl"
      className="bg-background text-foreground flex min-h-full flex-1 items-center justify-center px-4 py-8"
    >
      <div className="bg-card border-border/60 w-full max-w-sm rounded-2xl border p-6 shadow-md">
        <div className="mb-6 flex flex-col items-center gap-2 text-center">
          <div className="bg-primary/10 text-primary flex size-11 items-center justify-center rounded-full">
            <Lock className="size-5" aria-hidden="true" />
          </div>
          <h1 className="font-display text-xl font-medium tracking-tight">כניסה למערכת</h1>
          <p className="text-muted-foreground text-xs">הזדהות אישית לגישה לצ׳אט הסוכנים</p>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="login-password">סיסמה</Label>
            <Input
              id="login-password"
              name="password"
              type="password"
              dir="ltr"
              autoComplete="current-password"
              required
              autoFocus
              disabled={isSubmitting}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="h-10 rounded-xl text-start"
            />
          </div>

          {errorMessage ? (
            <p
              role="alert"
              className="border-destructive/30 bg-destructive/10 text-destructive rounded-lg border px-3 py-2 text-xs"
            >
              {errorMessage}
            </p>
          ) : null}

          <AppButton
            type="submit"
            disabled={isSubmitting || password.length === 0}
            className="h-10 w-full rounded-xl font-medium"
          >
            {isSubmitting ? 'מתחבר...' : 'התחברות'}
          </AppButton>
        </form>
      </div>
    </div>
  )
}
