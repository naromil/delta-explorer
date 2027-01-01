import { DOWNLOAD_URL } from '../../../shared/app-update'
import { useAvailableUpdate } from '../hooks/useAvailableUpdate'

/** A quiet line above Settings while a newer version is out; it opens the download page. */
function SidebarUpdate(): React.JSX.Element | null {
  const version = useAvailableUpdate()
  if (version === null) return null
  return (
    <a
      className="sidebar-nav-item sidebar-update"
      href={DOWNLOAD_URL}
      target="_blank"
      rel="noopener noreferrer"
      draggable={false}
      // As the tabs do: a click lets go of focus, so Enter back on the board does not open it again.
      onClick={(e) => {
        if (e.detail > 0) e.currentTarget.blur()
      }}
      title={`Version ${version} is out, you have ${__APP_VERSION__}. Opens the download page in your browser.`}
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M12 3v12M7 10l5 5 5-5M4 20h16" />
      </svg>
      <span className="sidebar-nav-label">Get version {version}</span>
    </a>
  )
}

export default SidebarUpdate
