/**
 * The board's preferences from Settings (#183), given by the app the boards run in. A host that
 * gives none (the extension) gets the defaults, which are what the boards did before.
 */
import { createContext, useContext } from 'react'
import { DEFAULT_BOARD_PREFERENCES } from '@delta/core/board-preferences'
import type { BoardPreferences } from '@delta/core/board-preferences'

export const BoardPreferencesContext = createContext<BoardPreferences>(DEFAULT_BOARD_PREFERENCES)

export function useBoardPreferences(): BoardPreferences {
  return useContext(BoardPreferencesContext)
}
