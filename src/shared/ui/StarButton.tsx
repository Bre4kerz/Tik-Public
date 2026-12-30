import type { ElementType } from 'react'
import { useDocumentTheme } from '../useDocumentTheme'
import StarBorder, { type StarBorderProps } from './StarBorder'

const VARIANT_CLASS = { default: 'btn', primary: 'btn btn-primary' }

// Luz de cada tema: el acento, salvo en los botones ya rellenos de acento, donde no se vería.
const LIGHT_COLOR = {
  dark: { plain: '#6acdee', primary: '#ffffff' },
  light: { plain: '#0a5f7f', primary: '#6acdee' },
}

type StarButtonProps<T extends ElementType> = Omit<StarBorderProps<T>, 'className' | 'color' | 'theme'> & {
  as?: T
  variant?: keyof typeof VARIANT_CLASS
}

/**
 * Botón (.btn) con una luz que recorre su borde; `as` lo vuelve Link o enlace.
 * Solo para acciones principales: si todo brilla, nada destaca.
 */
export function StarButton<T extends ElementType = 'button'>({ variant = 'default', ...props }: StarButtonProps<T>) {
  const theme = useDocumentTheme()
  return (
    <StarBorder
      radius={6}
      thickness={1.5}
      {...(props as StarBorderProps)}
      className={VARIANT_CLASS[variant]}
      color={LIGHT_COLOR[theme][variant === 'primary' ? 'primary' : 'plain']}
      theme={theme}
    />
  )
}
