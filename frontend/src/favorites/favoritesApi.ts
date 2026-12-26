import { useIsMutating, useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import { useEffect } from 'react'
import { api, isApiError } from '../api/client'
import { qk } from '../api/queries'
import type { EventPageOut, FavoriteStateOut, SessionOut } from '../api/schema.gen'
import { useAuth } from '../contexts/AuthContext'

export type FavoriteSort = 'saved' | 'date'

interface FavoritesParams {
  childId: number | null
  sort: FavoriteSort
  page: number
}

// Event edits, trash and same-day reordering invalidate ['timeline']. A bookmark changes only this user's pages.
const pages = (userId: number | undefined) => ['timeline', 'favorites', userId, 'pages'] as const
const refresh = {
  staleTime: 0,
  refetchOnMount: 'always',
  refetchOnWindowFocus: 'always',
  networkMode: 'always',
  retry: false,
} as const

// Query handles visibility changes. Switching between two visible windows only fires focus.
function useWindowFocus({ isEnabled, refetch }: UseQueryResult) {
  useEffect(() => {
    if (!isEnabled) return
    const update = () => void refetch({ cancelRefetch: false })
    window.addEventListener('focus', update)
    return () => window.removeEventListener('focus', update)
  }, [isEnabled, refetch])
}

export function useFavorites(params: FavoritesParams, enabled: boolean) {
  const { user } = useAuth()
  const list = useQuery({
    ...refresh,
    queryKey: [...pages(user?.id), params],
    enabled: !!user && enabled,
    queryFn: ({ signal }) => api.get<EventPageOut>('/api/favorites', {
      signal,
      params: { child_id: params.childId, sort: params.sort, page: params.page, page_size: 18 },
    }),
  })
  useWindowFocus(list)
  return list
}

/** The list already knows its cards are saved. Only the open detail needs a status request. */
export function useFavorite(eventId: number, listed: boolean) {
  const client = useQueryClient()
  const userId = useAuth().user?.id
  const key = ['timeline', 'favorites', userId, 'event', eventId] as const
  const url = `/api/favorites/${eventId}`
  const state = useQuery({
    ...refresh,
    queryKey: key,
    enabled: userId !== undefined && !listed,
    queryFn: ({ signal }) => api.get<FavoriteStateOut>(url, { signal }),
  })
  useWindowFocus(state)
  const change = useMutation({
    mutationKey: key,
    // Never queue a write to be sent after a different account has signed in.
    networkMode: 'always',
    mutationFn: (save: boolean) => save ? api.put(url) : api.del(url),
    onSuccess: (_, saved) => {
      if (client.getQueryData<SessionOut>(qk.session)?.user?.id !== userId) return
      void client.cancelQueries({ queryKey: key })
      client.setQueryData<FavoriteStateOut>(key, { saved })
      return client.invalidateQueries({ queryKey: pages(userId) })
    },
  })
  const pending = useIsMutating({ mutationKey: key }) > 0
  const unavailable = isApiError(change.error, 'event_not_found') || (!listed && isApiError(state.error, 'event_not_found'))
  useEffect(() => {
    if (!unavailable) return
    void client.invalidateQueries({ queryKey: qk.event(eventId) })
    void client.invalidateQueries({ queryKey: pages(userId) })
  }, [unavailable, client, eventId, userId])

  const saved = listed || state.data?.saved
  return {
    saved,
    pending,
    readError: !listed && state.isError,
    writeError: change.isError && change.variables !== saved,
    retryRead: state.refetch,
    toggle: () => {
      if (saved !== undefined && !client.isMutating({ mutationKey: key })) change.mutate(!saved)
    },
  }
}
