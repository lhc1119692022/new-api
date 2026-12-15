import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { getUserAvatarFallback } from '@/lib/avatar'
import { cn } from '@/lib/utils'

const sizes = {
  nav: { root: 'nav-user-avatar size-8 after:hidden', text: 'text-xs' },
  sm: { root: 'size-6', text: 'text-[11px]' },
  default: { root: 'size-8', text: 'text-xs' },
  mobile: { root: 'size-9', text: 'text-xs' },
  profile: { root: 'size-14', text: 'text-xl' },
}

type UserAvatarProps = {
  name: string
  size?: keyof typeof sizes
  masked?: boolean
  className?: string
}

/** Pair with a visible name or an accessible label on the trigger. */
export function UserAvatar(props: UserAvatarProps) {
  const size = sizes[props.size ?? 'default']
  return (
    <Avatar
      aria-hidden='true'
      className={cn('overflow-hidden', size.root, props.className)}
    >
      <AvatarFallback
        className={cn(
          'leading-none font-semibold',
          size.text,
          props.masked ? 'bg-muted text-muted-foreground' : 'user-portrait'
        )}
      >
        {props.masked ? '•' : getUserAvatarFallback(props.name)}
      </AvatarFallback>
    </Avatar>
  )
}
