import { Navigate, useLocation, useParams } from 'react-router-dom'

/**
 * A share link the API did not answer: the host has no rule for `/s/`, or the
 * service worker served the saved app because the network was slow or away.
 * Keeps the query, which is where a shared quote carries its passage.
 */
export function ShareRedirect() {
  const { slug = '', chapter } = useParams()
  const { search } = useLocation()
  const story = encodeURIComponent(slug)

  return (
    <Navigate
      to={
        (chapter === undefined
          ? `/story/${story}`
          : `/read/${story}/${encodeURIComponent(chapter)}`) + search
      }
      replace
    />
  )
}
