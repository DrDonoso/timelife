import type { Messages } from '../../types'
import type { favorites as source } from '../es/favorites'

export const favorites: Messages<typeof source> = {
  title: 'Os meus favoritos',
  privacy: 'Só tu',
  save: 'Guardar nos meus favoritos · Só tu',
  remove: 'Remover dos meus favoritos · Só tu',
  removeItem: 'Remover «{title}» dos meus favoritos',
  readError: 'Não foi possível verificar se este marco está nos teus favoritos.',
  saveError: 'Não foi possível guardar o marco nos teus favoritos.',
  removeError: 'Não foi possível remover o marco dos teus favoritos.',
  loadError: 'Não foi possível carregar os teus favoritos.',
  filter: 'Filtrar por criança',
  count: { one: '{count} favorito', other: '{count} favoritos' },
  sort: 'Ordenar favoritos',
  savedFirst: 'Guardados recentemente',
  dateFirst: 'Data do marco (mais recentes primeiro)',
  pagination: 'Paginação dos favoritos',
  empty: 'Ainda não tens favoritos',
  hint: 'Abre um marco e toca no coração para o guardares aqui. Só tu podes ver os teus favoritos.',
  noMatches: 'Não tens favoritos de {name}',
  showAll: 'Ver todos os favoritos',
  back: 'Voltar aos meus favoritos',
}
