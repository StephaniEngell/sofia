export function configurePermissions(session, origin) {
  function isLocal(contents, requestingUrl, isMainFrame) {
    return contents?.getURL().startsWith(origin + '/') &&
      isMainFrame !== false && URL.canParse(requestingUrl) && new URL(requestingUrl).origin === origin
  }

  session.setPermissionRequestHandler((contents, permission, callback, details) => {
    const audioOnly = details.mediaTypes?.length === 1 && details.mediaTypes[0] === 'audio'
    callback(Boolean(isLocal(contents, details.requestingUrl, details.isMainFrame) &&
      (permission === 'clipboard-sanitized-write' || (permission === 'media' && audioOnly))))
  })

  session.setPermissionCheckHandler((contents, permission, requestingOrigin, details) =>
    Boolean(isLocal(contents, requestingOrigin, details.isMainFrame) &&
      (permission === 'clipboard-sanitized-write' || (permission === 'media' && details.mediaType === 'audio'))),
  )
}
