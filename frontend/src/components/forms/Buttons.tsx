import type { ButtonHTMLAttributes } from 'react'

type Props = ButtonHTMLAttributes<HTMLButtonElement>

const styles = {
  primary: 'bg-teal-700 text-white shadow-sm hover:bg-teal-800',
  secondary: 'border border-slate-200 bg-white text-slate-700 hover:border-teal-200 hover:bg-teal-50',
  danger: 'bg-rose-700 text-white hover:bg-rose-800',
}

function Button({
  variant,
  type = 'button',
  className = '',
  ...props
}: Props & { variant: keyof typeof styles }) {
  const base =
    'inline-flex min-h-10 items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-50'
  return <button {...props} type={type} className={[base, styles[variant], className].join(' ')} />
}

export function PrimaryButton(props: Props) {
  return <Button {...props} variant="primary" />
}

export function SecondaryButton(props: Props) {
  return <Button {...props} variant="secondary" />
}

export function DangerButton(props: Props) {
  return <Button {...props} variant="danger" />
}
