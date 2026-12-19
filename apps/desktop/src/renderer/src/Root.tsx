import { UiHostProvider } from '@delta/ui/host'
import { BoardPreferencesContext } from '@delta/ui/lib/board-preferences'
import App from './App'
import LookupApp from './LookupApp'
import { desktopHost } from './desktop-host'
import { useStoredBoardPreferences } from './hooks/useBoardPreferences'

function Root(): React.JSX.Element {
  const isLookup = typeof window !== 'undefined' && window.location.search.includes('role=lookup')
  const preferences = useStoredBoardPreferences()

  return (
    <UiHostProvider host={desktopHost}>
      <BoardPreferencesContext.Provider value={preferences}>
        {isLookup ? <LookupApp /> : <App />}
      </BoardPreferencesContext.Provider>
    </UiHostProvider>
  )
}

export default Root
