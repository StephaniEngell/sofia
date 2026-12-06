import { generateVAPIDKeys, sendNotification } from 'web-push'

const PUSH_HOSTS = new Set([
  'fcm.googleapis.com', 'android.googleapis.com', 'updates.push.services.mozilla.com',
  'web.push.apple.com', 'wns2-bl2p.notify.windows.com',
])

export function createNotifications(state, persist, publicOrigin) {
  if (!state.vapid) {
    state.vapid = generateVAPIDKeys()
    persist()
  }
  const subscriptions = state.subscriptions

  function subscribe(device, value) {
    const url = new URL(value?.endpoint ?? '')
    const host = url.hostname
    const allowed = PUSH_HOSTS.has(host) || host.endsWith('.push.apple.com') ||
      host.endsWith('.notify.windows.com') || host.endsWith('.push.services.mozilla.com')
    if (url.protocol !== 'https:' || url.port || url.username || url.password || !allowed ||
      url.href.length > 2500 || !/^[\w-]{80,100}$/.test(value.keys?.p256dh ?? '') ||
      !/^[\w-]{20,32}$/.test(value.keys?.auth ?? '')) {
      throw new Error('Inscrição de notificações inválida.')
    }
    subscriptions[device] = { origin: publicOrigin(), endpoint: url.href, keys: value.keys }
    persist()
  }

  async function send(body, device) {
    const origin = publicOrigin()
    const subject = process.env.SOFIA_VAPID_SUBJECT || origin
    if (!subject) return false
    const vapidDetails = { subject, ...state.vapid }
    const entries = device ? [[device, subscriptions[device]]] : Object.entries(subscriptions)
    const results = await Promise.all(entries.map(async ([id, subscription]) => {
      if (subscription?.origin !== origin) return false
      try {
        await sendNotification(subscription, JSON.stringify({ title: 'Sofia', body }), {
          vapidDetails, TTL: 900, timeout: 9000,
        })
        return true
      } catch (error) {
        if ((error.statusCode === 404 || error.statusCode === 410) && subscriptions[id] === subscription) {
          delete subscriptions[id]
          persist()
        }
        return false
      }
    }))
    return results.some(Boolean)
  }

  return {
    publicKey: state.vapid.publicKey,
    subscribe,
    send,
    unsubscribe(device) {
      if (!(device in subscriptions)) return
      delete subscriptions[device]
      persist()
    },
  }
}
