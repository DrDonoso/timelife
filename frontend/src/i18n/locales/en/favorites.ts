import type { Messages } from '../../types'
import type { favorites as source } from '../es/favorites'

export const favorites: Messages<typeof source> = {
  title: 'My favorites',
  privacy: 'Only you',
  save: 'Save to my favorites · Only you',
  remove: 'Remove from my favorites · Only you',
  removeItem: 'Remove “{title}” from my favorites',
  readError: 'Could not check whether this milestone is in your favorites.',
  saveError: 'Could not save this milestone to your favorites.',
  removeError: 'Could not remove this milestone from your favorites.',
  loadError: 'Could not load your favorites.',
  filter: 'Filter by child',
  count: { one: '{count} favorite', other: '{count} favorites' },
  sort: 'Sort favorites',
  savedFirst: 'Recently saved',
  dateFirst: 'Milestone date (newest first)',
  pagination: 'Favorites pagination',
  empty: 'No favorites yet',
  hint: 'Open a milestone and tap the heart to save it here. Only you can see your favorites.',
  noMatches: 'No favorites for {name}',
  showAll: 'Show all favorites',
  back: 'Back to my favorites',
}
