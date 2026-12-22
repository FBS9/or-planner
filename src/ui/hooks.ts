import { useSyncExternalStore } from 'react'

const media = matchMedia('(min-width: 1000px)')
export const useWide = () => useSyncExternalStore((run) => {
  media.addEventListener('change', run)
  return () => media.removeEventListener('change', run)
}, () => media.matches)
