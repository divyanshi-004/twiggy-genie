
import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import './App.css'
import genieHero from './assets/genie-hero.webp'

type Diet = 'veg' | 'jain' | 'eggetarian' | 'nonveg'
type AuthMode = 'login' | 'signup'

type UserProfile = {
  id: string
  name?: string | null
  email?: string | null
  diet: Diet
  allergens: string[]
  city: string
  default_budget: number
  address?: string | null
}

type Restaurant = {
  id: string
  name: string
  city?: string
  cuisine?: string
  rating?: number
  is_open?: boolean
  min_dish_price?: number
  max_dish_price?: number
  available_dish_count?: number
  estimated_delivery?: {
    total_minutes?: number
    prep_minutes?: number
    distance_km?: number
    travel_minutes?: number
  }
}

type Dish = {
  id: string
  restaurant_id: string
  name: string
  veg_type?: string
  jain_friendly?: boolean
  allergens?: string[]
  price: number
  prep_minutes?: number
  rating?: number
  spice_level?: number
}

type CartItem = {
  dish_id: string
  restaurant_id: string
  name: string
  veg_type?: string
  jain_friendly?: boolean
  allergens?: string[]
  unit_price: number
  quantity: number
  prep_minutes?: number
}

type Cart = {
  restaurant?: { id: string; name: string; city?: string; is_open?: boolean }
  items: CartItem[]
  subtotal: number
  delivery_fee?: number
  total: number
  estimated_delivery?: { total_minutes?: number }
  violations?: string[]
}

type OrderPreview = {
  confirmation_id: string
  expires_at: string
  restaurant?: { id: string; name: string }
  items: CartItem[]
  subtotal: number
  delivery_fee?: number
  total: number
  estimated_delivery?: { total_minutes?: number }
  requires_high_value_confirmation: boolean
  high_value_confirmation_message?: string | null
  requires_user_confirmation: boolean
}

type PlacedOrder = {
  id?: string
  order_number?: string
  restaurant_name?: string
  total?: number
  status?: string
  estimated_delivery_minutes?: number
}

type SmartRecommendationContext = {
  city: string
  timezone: 'Asia/Kolkata'
  local_time: string
  daypart: 'breakfast' | 'lunch' | 'evening_snacks' | 'dinner'
  label: 'Breakfast' | 'Lunch' | 'Evening Snacks' | 'Dinner'
}

type SmartRecommendation = {
  dish: {
    id: string
    name: string
    price: number
    rating: number
    veg_type: 'veg' | 'egg' | 'nonveg'
  }
  restaurant: {
    id: string
    name: string
    cuisine: string
    rating: number
  }
  reason: string
}

type SmartWeather = {
  status: 'available' | 'unavailable'
  condition: 'rainy' | 'hot' | 'cool' | 'mild' | 'unknown'
  temperature_c: number | null
  apparent_temperature_c: number | null
  precipitation_mm: number | null
  rain_mm: number | null
  showers_mm: number | null
  weather_code: number | null
  description: string
  source: 'Open-Meteo'
  attribution_url: string
}

type SmartPicksResponse = {
  context: SmartRecommendationContext
  message: string
  recommendations: SmartRecommendation[]
  weather: SmartWeather
}

type ChatMessage = {
  id: string
  role: 'assistant' | 'user'
  text: string
}

type ToolTrace = {
  id: string
  name: string
  args: string
  status: 'running' | 'success' | 'error'
  detail?: string
}

type AuthResponse = { token: string; user?: UserProfile }

const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune']
const DIETS: Diet[] = ['veg', 'jain', 'eggetarian', 'nonveg']
const ALLERGEN_OPTIONS = [
  'peanut', 'tree_nut', 'gluten', 'dairy',
  'soy', 'sesame', 'shellfish', 'egg',
]
const TOKEN_KEY = 'twiggy_access_token'
const CUISINES = ['South Indian', 'North Indian', 'Chinese', 'Street Food', 'Desserts']

const TOOL_LABELS: Record<string, string> = {
  search_restaurants: 'Search restaurants',
  get_menu: 'Get restaurant menu',
  add_to_cart: 'Add dish to cart',
  view_cart: 'View cart',
  preview_order: 'Preview order',
  confirm_high_value: 'Confirm high-value order',
  place_order: 'Place confirmed order',
  track_order: 'Track order',
  cancel_order: 'Cancel order',
}

function makeId() {
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`
}

function money(value: number | undefined) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(value ?? 0)
}

function parseJsonIfPossible(value: unknown): unknown {
  if (typeof value !== 'string') return value

  try {
    return JSON.parse(value) as unknown
  } catch {
    return value
  }
}

function unwrapMcpResult(result: unknown): unknown {
  const packet = result as {
    structuredContent?: unknown
    content?: Array<{ type?: string; text?: string }>
    isError?: boolean
  }

  const structured = packet.structuredContent as {
    success?: boolean
    data?: unknown
  } | undefined

  if (structured && typeof structured === 'object' && 'success' in structured) {
    if (structured.success === false) {
      throw new Error(
        typeof structured.data === 'string'
          ? structured.data
          : 'The MCP tool returned an error.',
      )
    }

    if ('data' in structured) {
      return parseJsonIfPossible(structured.data)
    }
  }

  const textPart = packet.content?.find(
    (part) => part.type === 'text' && typeof part.text === 'string',
  )

  if (packet.isError) {
    throw new Error(textPart?.text ?? 'The MCP tool call failed.')
  }

  if (textPart?.text) {
    return parseJsonIfPossible(textPart.text)
  }

  return structured ?? result
}

function unwrapAgentResult(value: unknown): unknown {
  let result = parseJsonIfPossible(value)

  if (!result || typeof result !== 'object') return result

  const packet = result as {
    structuredContent?: unknown
    content?: Array<{ type?: string; text?: string }>
    success?: boolean
    data?: unknown
  }

  if (packet.structuredContent) {
    result = packet.structuredContent
  }

  if (result && typeof result === 'object') {
    const current = result as {
      success?: boolean
      data?: unknown
      content?: Array<{ type?: string; text?: string }>
    }

    if (current.success === false) {
      throw new Error(
        typeof current.data === 'string'
          ? current.data
          : 'The agent tool returned an error.',
      )
    }

    if ('data' in current) {
      return parseJsonIfPossible(current.data)
    }

    const textPart = current.content?.find(
      (part) => part.type === 'text' && typeof part.text === 'string',
    )

    if (textPart?.text) {
      return parseJsonIfPossible(textPart.text)
    }
  }

  return result
}

async function apiRequest<T>(
  path: string,
  token: string | null,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers)

  if (token) headers.set('Authorization', `Bearer ${token}`)

  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }

  const response = await fetch(`/api${path}`, {
    ...init,
    headers,
    credentials: 'same-origin',
  })

  const payload = await response.json().catch(() => ({})) as { error?: string }

  if (!response.ok) {
    throw new Error(payload.error ?? `Request failed (${response.status}).`)
  }

  return payload as T
}

function initials(user: UserProfile | null) {
  return (user?.name || user?.email || 'G').slice(0, 1).toUpperCase()
}

function cuisineGlyph(cuisine?: string) {
  const value = cuisine?.toLowerCase() ?? ''

  if (value.includes('south')) return '🥞'
  if (value.includes('north')) return '🍛'
  if (value.includes('chinese')) return '🥢'
  if (value.includes('street')) return '🥙'
  if (value.includes('dessert')) return '🍮'

  return '🍽️'
}

function App() {
  const clientRef = useRef<Client | null>(null)
  const messageEndRef = useRef<HTMLDivElement | null>(null)
  const smartRequestRef = useRef(0)
  const smartInFlightRef = useRef(false)

  const [authBooting, setAuthBooting] = useState(true)
  const [authMode, setAuthMode] = useState<AuthMode>('login')
  const [authBusy, setAuthBusy] = useState(false)
  const [authError, setAuthError] = useState('')

  const [form, setForm] = useState({
    name: '',
    email: '',
    password: '',
    city: 'Bengaluru',
    diet: 'veg' as Diet,
    address: '',
    allergens: ['peanut'] as string[],
  })

  const [token, setToken] = useState<string | null>(null)
  const [user, setUser] = useState<UserProfile | null>(null)
  const [mcpReady, setMcpReady] = useState(false)
  const [mcpError, setMcpError] = useState('')
  const [toolNames, setToolNames] = useState<string[]>([])
  const [toolTraces, setToolTraces] = useState<ToolTrace[]>([])

  const [restaurants, setRestaurants] = useState<Restaurant[]>([])
  const [restaurantQuery, setRestaurantQuery] = useState('')
  const [activeCuisine, setActiveCuisine] = useState('')
  const [activeRestaurant, setActiveRestaurant] = useState<Restaurant | null>(null)
  const [menuDishes, setMenuDishes] = useState<Dish[]>([])

  const [cart, setCart] = useState<Cart | null>(null)
  const [preview, setPreview] = useState<OrderPreview | null>(null)
  const [orderDetailsApproved, setOrderDetailsApproved] = useState(false)
  const [latestOrder, setLatestOrder] = useState<PlacedOrder | null>(null)
  const [, setLastAddedDishId] = useState<string | null>(null)

  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [pageError, setPageError] = useState('')
  const [restaurantLoading, setRestaurantLoading] = useState(false)
  const [menuLoading, setMenuLoading] = useState(false)
  const [activeNav, setActiveNav] = useState('home')
  const [smartPicks, setSmartPicks] = useState<SmartPicksResponse | null>(null)
  const [smartLoading, setSmartLoading] = useState(false)
  const [smartError, setSmartError] = useState('')

  // Maintains the backend agent's conversation across chat turns.
  const [conversationId, setConversationId] = useState<string | null>(null)

  function addAssistantMessage(text: string) {
    setMessages((current) => [
      ...current,
      { id: makeId(), role: 'assistant', text },
    ])
  }

  function addUserMessage(text: string) {
    setMessages((current) => [
      ...current,
      { id: makeId(), role: 'user', text },
    ])
  }

  function updateAssistantMessage(id: string, text: string) {
    setMessages((current) =>
      current.map((message) =>
        message.id === id ? { ...message, text } : message,
      ),
    )
  }

  async function connectMcp(accessToken: string) {
    if (clientRef.current) {
      await clientRef.current.close().catch(() => undefined)
      clientRef.current = null
    }

    const [{ Client }, { StreamableHTTPClientTransport }] =
      await Promise.all([
        import('@modelcontextprotocol/sdk/client/index.js'),
        import('@modelcontextprotocol/sdk/client/streamableHttp.js'),
      ])

    const client = new Client({
      name: 'twiggy-genie-web',
      version: '1.0.0',
    })

    const transport = new StreamableHTTPClientTransport(
      new URL('/mcp', window.location.origin),
      {
        requestInit: {
          headers: { Authorization: `Bearer ${accessToken}` },
        },
      },
    )

    await client.connect(transport)

    const listed = await client.listTools()

    clientRef.current = client
    setToolNames(listed.tools.map((tool) => tool.name))
    setMcpReady(true)
    setMcpError('')
  }

  async function finishAuthentication(accessToken: string) {
    sessionStorage.setItem(TOKEN_KEY, accessToken)
    setToken(accessToken)

    const response = await apiRequest<{ user: UserProfile }>(
      '/auth/me',
      accessToken,
    )

    setUser(response.user)

    try {
      await connectMcp(accessToken)
    } catch (error) {
      setMcpReady(false)
      setMcpError(
        error instanceof Error
          ? error.message
          : 'Could not connect to the ordering service.',
      )
    }
  }

  useEffect(() => {
    let cancelled = false
    const savedToken = sessionStorage.getItem(TOKEN_KEY)

    if (!savedToken) {
      setAuthBooting(false)
      return
    }

    void (async () => {
      try {
        const response = await apiRequest<{ user: UserProfile }>(
          '/auth/me',
          savedToken,
        )

        if (cancelled) return

        setToken(savedToken)
        setUser(response.user)
        await connectMcp(savedToken)
      } catch {
        sessionStorage.removeItem(TOKEN_KEY)

        if (!cancelled) {
          setToken(null)
          setUser(null)
          setMcpReady(false)
        }
      } finally {
        if (!cancelled) setAuthBooting(false)
      }
    })()

    return () => {
      cancelled = true
    }
    // Restore a single browser session on first render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!user || !mcpReady) return

    setMessages([
      {
        id: makeId(),
        role: 'assistant',
        text: `Hi${user.name ? ` ${user.name}` : ''}. I'm Twiggy Genie, your food concierge. Tell me what you're craving, and I'll help you find restaurants, explore menus and build your order. I'll always show you an order preview before checkout.`,
      },
    ])

    void refreshRestaurants()
    void refreshCart()

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, mcpReady])

  useEffect(() => {
    if (!token || !user) {
      smartRequestRef.current += 1
      smartInFlightRef.current = false
      setSmartPicks(null)
      setSmartLoading(false)
      setSmartError('')
      return
    }

    void refreshSmartPicks()

    return () => {
      smartRequestRef.current += 1
      smartInFlightRef.current = false
    }
    // Fetch once per authenticated user or token session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, user?.id])

  useEffect(() => {
    messageEndRef.current?.scrollIntoView({
      behavior: 'smooth',
      block: 'end',
    })
  }, [messages, busy])

  async function authenticate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setAuthError('')
    setAuthBusy(true)

    try {
      const endpoint = authMode === 'signup' ? '/auth/signup' : '/auth/login'

      const body = authMode === 'signup'
        ? {
            name: form.name.trim(),
            email: form.email.trim(),
            password: form.password,
            diet: form.diet,
            allergens: form.allergens,
            city: form.city,
            default_budget: 500,
            address: form.address.trim()
              ? {
                  label: 'Home',
                  line1: form.address.trim(),
                }
              : undefined,
          }
        : {
            email: form.email.trim(),
            password: form.password,
          }

      const result = await apiRequest<AuthResponse>(
        endpoint,
        null,
        { method: 'POST', body: JSON.stringify(body) },
      )

      if (!result.token) {
        throw new Error('The server did not return an access token.')
      }

      await finishAuthentication(result.token)
    } catch (error) {
      setAuthError(
        error instanceof Error ? error.message : 'Authentication failed.',
      )
    } finally {
      setAuthBusy(false)
      setAuthBooting(false)
    }
  }

  async function startEvaluationDemo() {
    setAuthError('')
    setAuthBusy(true)

    try {
      const result = await apiRequest<{ token: string }>(
        '/eval/token',
        null,
        {
          method: 'POST',
          body: JSON.stringify({
            diet: 'veg',
            allergens: ['peanut'],
            city: 'Bengaluru',
            budget: 500,
          }),
        },
      )

      await finishAuthentication(result.token)
    } catch (error) {
      setAuthError(
        error instanceof Error
          ? error.message
          : 'Could not create a demo profile.',
      )
    } finally {
      setAuthBusy(false)
      setAuthBooting(false)
    }
  }

  async function logout() {
    if (clientRef.current) {
      await clientRef.current.close().catch(() => undefined)
    }

    clientRef.current = null
    sessionStorage.removeItem(TOKEN_KEY)

    setToken(null)
    setUser(null)
    setMcpReady(false)
    setToolNames([])
    setToolTraces([])
    setRestaurants([])
    setMenuDishes([])
    setActiveRestaurant(null)
    setCart(null)
    setPreview(null)
    setLatestOrder(null)
    setMessages([])
    setConversationId(null)
  }

  async function invokeTool(
    name: string,
    args: Record<string, unknown> = {},
  ): Promise<unknown> {
    const client = clientRef.current

    if (!client) {
      throw new Error('The MCP connection is not ready. Reconnect and try again.')
    }

    const traceId = makeId()

    setToolTraces((current) => [
      {
        id: traceId,
        name,
        args: JSON.stringify(args),
        status: 'running' as const,
      },
      ...current,
    ].slice(0, 8))

    try {
      const result = await client.callTool({
        name,
        arguments: args,
      })

      const data = unwrapMcpResult(result)

      setToolTraces((current) =>
        current.map((trace) =>
          trace.id === traceId
            ? { ...trace, status: 'success', detail: 'Completed' }
            : trace,
        ),
      )

      return data
    } catch (error) {
      const message = error instanceof Error
        ? error.message
        : 'Tool call failed.'

      setToolTraces((current) =>
        current.map((trace) =>
          trace.id === traceId
            ? { ...trace, status: 'error', detail: message }
            : trace,
        ),
      )

      throw error
    }
  }

  async function refreshRestaurants(cuisine = '') {
    if (!user) return

    setRestaurantLoading(true)
    setPageError('')
    setActiveCuisine(cuisine)

    try {
      const args: Record<string, unknown> = {
        city: user.city,
        open_only: true,
      }

      if (cuisine.trim()) args.cuisine = cuisine.trim()

      const result = await invokeTool(
        'search_restaurants',
        args,
      ) as { restaurants?: Restaurant[] }

      setRestaurants(
        Array.isArray(result?.restaurants) ? result.restaurants : [],
      )
    } catch (error) {
      setPageError(
        error instanceof Error ? error.message : 'Restaurant search failed.',
      )
    } finally {
      setRestaurantLoading(false)
    }
  }

  async function refreshCart() {
    if (!clientRef.current) return

    try {
      const result = await invokeTool('view_cart') as
        | { cart?: Cart }
        | Cart

      const nextCart = (result as { cart?: Cart })?.cart ?? result as Cart

      setCart(
        nextCart && Array.isArray(nextCart.items)
          ? nextCart
          : { items: [], subtotal: 0, total: 0, violations: [] },
      )
    } catch (error) {
      setPageError(
        error instanceof Error ? error.message : 'Could not load your cart.',
      )
    }
  }

  async function refreshSmartPicks() {
    if (!token || !user || smartInFlightRef.current) return

    smartInFlightRef.current = true
    const requestId = ++smartRequestRef.current
    setSmartLoading(true)
    setSmartError('')

    try {
      const response = await apiRequest<SmartPicksResponse>(
        '/recommendations/context',
        token,
      )

      if (requestId !== smartRequestRef.current) return

      setSmartPicks(response)
    } catch (error) {
      if (requestId !== smartRequestRef.current) return

      const message = error instanceof Error
        ? error.message
        : 'Could not load Smart Picks.'

      if (/authentication|required|expired|unavailable/i.test(message)) {
        setSmartError('Your session needs to be refreshed. Please sign in again.')
        void logout()
      } else {
        setSmartError('Could not load Smart Picks right now.')
      }
    } finally {
      if (requestId === smartRequestRef.current) {
        setSmartLoading(false)
        smartInFlightRef.current = false
      }
    }
  }

  async function openMenu(restaurant: Restaurant) {
    if (!user) return

    setActiveRestaurant(restaurant)
    setMenuDishes([])
    setMenuLoading(true)
    setPageError('')

    try {
      const result = await invokeTool('get_menu', {
        restaurant_id: restaurant.id,
        veg_only: user.diet === 'veg' || user.diet === 'jain',
        jain_only: user.diet === 'jain',
      }) as { dishes?: Dish[] }

      setMenuDishes(Array.isArray(result?.dishes) ? result.dishes : [])

      addAssistantMessage(
        `I opened ${restaurant.name}'s menu. The backend filtered it using your saved dietary and allergen profile.`,
      )

      setActiveNav('discover')
    } catch (error) {
      setPageError(
        error instanceof Error ? error.message : 'Could not load this menu.',
      )
    } finally {
      setMenuLoading(false)
    }
  }

  async function addDish(dish: Dish, quantity = 1) {
    setBusy(true)
    setPageError('')

    try {
      await invokeTool('add_to_cart', {
        dish_id: dish.id,
        quantity,
      })

      setLastAddedDishId(dish.id)
      setPreview(null)
      setOrderDetailsApproved(false)

      await refreshCart()

      addAssistantMessage(
        `Added ${quantity} × ${dish.name} to your cart. The commerce API rechecked your dietary and allergen restrictions.`,
      )
    } catch (error) {
      setPageError(
        error instanceof Error ? error.message : 'Could not add this dish.',
      )

      addAssistantMessage(
        error instanceof Error ? error.message : 'I could not add that dish.',
      )
    } finally {
      setBusy(false)
    }
  }

  async function setCartQuantity(item: CartItem, nextQuantity: number) {
    if (!token || nextQuantity === item.quantity) return

    setBusy(true)
    setPageError('')

    try {
      if (nextQuantity <= 0) {
        await apiRequest(
          `/cart/items/${encodeURIComponent(item.dish_id)}`,
          token,
          { method: 'DELETE' },
        )
      } else {
        await apiRequest(
          `/cart/items/${encodeURIComponent(item.dish_id)}`,
          token,
          {
            method: 'PATCH',
            body: JSON.stringify({ quantity: nextQuantity }),
          },
        )
      }

      setPreview(null)
      setOrderDetailsApproved(false)
      await refreshCart()
    } catch (error) {
      setPageError(
        error instanceof Error ? error.message : 'Could not update the cart.',
      )
    } finally {
      setBusy(false)
    }
  }

  async function createOrderPreview() {
    setBusy(true)
    setPageError('')

    try {
      if (!cart?.items?.length) {
        throw new Error('Add at least one dish before previewing an order.')
      }

      const result = await invokeTool('preview_order') as OrderPreview

      setPreview(result)
      setOrderDetailsApproved(false)

      addAssistantMessage(
        `Your order preview is ready for ${money(result.total)}. Please review the items and approve before I place it.`,
      )

      setActiveNav('cart')
    } catch (error) {
      setPageError(
        error instanceof Error ? error.message : 'Could not preview your order.',
      )
    } finally {
      setBusy(false)
    }
  }

  async function placePreviewedOrder() {
    if (!preview) return

    setBusy(true)
    setPageError('')

    try {
      const result = await apiRequest<{ order?: PlacedOrder }>(
        '/orders',
        token,
        {
          method: 'POST',
          body: JSON.stringify({
            confirmation_id: preview.confirmation_id,
          }),
        },
      )

      const order = result.order ?? result as PlacedOrder

      setLatestOrder(order)
      setPreview(null)
      setOrderDetailsApproved(false)

      addAssistantMessage(
        `Your order ${order.order_number ?? ''} has been placed successfully. Current status: ${order.status ?? 'PLACED'}.`,
      )

      await refreshCart()
    } catch (error) {
      setPageError(
        error instanceof Error ? error.message : 'Order placement failed.',
      )
    } finally {
      setBusy(false)
    }
  }

  async function approvePreview() {
    if (!preview) return

    if (preview.requires_high_value_confirmation) {
      setOrderDetailsApproved(true)

      addAssistantMessage(
        'You approved the order details. Because the total is above ₹2,000, a second explicit approval is required before placement.',
      )

      return
    }

    await placePreviewedOrder()
  }

  async function approveHighValueAndPlace() {
    if (!preview) return

    setBusy(true)
    setPageError('')

    try {
      await apiRequest(
        '/orders/confirm-high-value',
        token,
        {
          method: 'POST',
          body: JSON.stringify({
            confirmation_id: preview.confirmation_id,
            confirmed: true,
          }),
        },
      )

      await placePreviewedOrder()
    } catch (error) {
      setPageError(
        error instanceof Error
          ? error.message
          : 'Additional approval could not be recorded.',
      )
    } finally {
      setBusy(false)
    }
  }

  async function trackLatestOrder() {
    if (!latestOrder?.order_number) {
      addAssistantMessage('There is no recent order in this session to track yet.')
      return
    }

    setBusy(true)

    try {
      const result = await invokeTool('track_order', {
        order_id: latestOrder.order_number,
      }) as {
        order?: { status?: string; order_number?: string }
        status?: string
        order_number?: string
      }

      const order = result.order ?? result

      addAssistantMessage(
        `Order ${order.order_number ?? latestOrder.order_number} is currently ${order.status ?? 'being processed'}.`,
      )
    } catch (error) {
      addAssistantMessage(
        error instanceof Error ? error.message : 'Could not track this order.',
      )
    } finally {
      setBusy(false)
    }
  }

  // Applies useful tool results to the visible restaurant, menu,
  // cart and checkout panels.
  async function applyAgentToolResult(
    name: string,
    args: Record<string, unknown>,
    rawResult: unknown,
  ) {
    let result: unknown

    try {
      result = unwrapAgentResult(rawResult)
    } catch {
      return
    }

    if (!result || typeof result !== 'object') return

    const data = result as {
      restaurants?: Restaurant[]
      dishes?: Dish[]
      cart?: Cart
      confirmation_id?: string
      order?: PlacedOrder
    }

    if (name === 'search_restaurants' && Array.isArray(data.restaurants)) {
      setRestaurants(data.restaurants)
      setActiveCuisine(
        typeof args.cuisine === 'string' ? args.cuisine : '',
      )
    }

    if (name === 'get_menu' && Array.isArray(data.dishes)) {
      setMenuDishes(data.dishes)

      const restaurantId = String(args.restaurant_id ?? '')
      const restaurant = restaurants.find(
        (item) => item.id === restaurantId,
      )

      if (restaurant) setActiveRestaurant(restaurant)

      setActiveNav('discover')
    }

    if (name === 'preview_order' && data.confirmation_id) {
      setPreview(data as OrderPreview)
      setOrderDetailsApproved(false)
      setActiveNav('cart')
    }

    if (name === 'view_cart' && data.cart) {
      setCart(data.cart)
    }

    if (name === 'add_to_cart') {
      setPreview(null)
      setOrderDetailsApproved(false)
    }
  }

  // Reads Server-Sent Events from the authenticated agent endpoint.
  async function runAgentChat(message: string) {
    if (!token) {
      throw new Error('Please sign in again before chatting with Genie.')
    }

    const assistantMessageId = makeId()
    let assistantText = ''
    let streamHadError = false
    let shouldRefreshCart = false
    let shouldRefreshRestaurants = false

    setMessages((current) => [
      ...current,
      { id: assistantMessageId, role: 'assistant', text: '' },
    ])

    const response = await fetch('/api/agent/chat', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      credentials: 'same-origin',
      body: JSON.stringify({
        message,
        ...(conversationId ? { conversation_id: conversationId } : {}),
      }),
    })

    if (!response.ok) {
      const payload = await response.json().catch(() => ({})) as {
        error?: string
        message?: string
      }

      throw new Error(
        payload.error ?? payload.message ?? `Agent request failed (${response.status}).`,
      )
    }

    if (!response.body) {
      throw new Error('The agent response did not provide a readable stream.')
    }

    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''

    async function handleEventBlock(block: string) {
      const lines = block.split(/\r?\n/)
      let eventName = 'message'
      const dataLines: string[] = []

      for (const line of lines) {
        if (line.startsWith('event:')) {
          eventName = line.slice(6).trim()
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trim())
        }
      }

      if (!dataLines.length) return

      let payload: Record<string, unknown>

      try {
        payload = JSON.parse(dataLines.join('\n')) as Record<string, unknown>
      } catch {
        return
      }

      switch (eventName) {
        case 'start': {
          if (typeof payload.conversation_id === 'string') {
            setConversationId(payload.conversation_id)
          }
          break
        }

        case 'delta': {
          if (typeof payload.text === 'string') {
            assistantText += payload.text
            updateAssistantMessage(assistantMessageId, assistantText)
          }
          break
        }

        case 'tool_start': {
          const name = String(payload.name ?? 'unknown_tool')
          const args = payload.arguments && typeof payload.arguments === 'object'
            ? payload.arguments as Record<string, unknown>
            : {}

          const trace: ToolTrace = {
            id: makeId(),
            name,
            args: JSON.stringify(args),
            status: 'running',
          }

          setToolTraces((current) => [trace, ...current].slice(0, 8))

          if (name === 'add_to_cart') shouldRefreshCart = true
          if (name === 'search_restaurants') shouldRefreshRestaurants = true

          break
        }

        case 'tool_result': {
          const name = String(payload.name ?? 'unknown_tool')
          const success = payload.success !== false
          const result = payload.result ?? payload.output
          const errorText = typeof payload.error === 'string'
            ? payload.error
            : 'Tool execution failed.'

          setToolTraces((current) => {
            const index = current.findIndex(
              (trace) => trace.name === name && trace.status === 'running',
            )

            if (index === -1) return current

            return current.map((trace, traceIndex) =>
              traceIndex === index
                ? {
                    ...trace,
                    status: success ? 'success' : 'error',
                    detail: success ? 'Completed' : errorText,
                  }
                : trace,
            )
          })

          if (success) {
            const args = payload.arguments && typeof payload.arguments === 'object'
              ? payload.arguments as Record<string, unknown>
              : {}

            await applyAgentToolResult(name, args, result)

            if (name === 'add_to_cart') shouldRefreshCart = true
            if (name === 'view_cart') shouldRefreshCart = false
          }

          break
        }

        case 'done': {
          if (typeof payload.conversation_id === 'string') {
            setConversationId(payload.conversation_id)
          }
          break
        }

        case 'error': {
          streamHadError = true
          throw new Error(
            typeof payload.message === 'string'
              ? payload.message
              : 'The agent encountered an error.',
          )
        }
      }
    }

    try {
      while (true) {
        const { value, done } = await reader.read()

        if (done) break

        buffer += decoder.decode(value, { stream: true })

        let boundary = buffer.indexOf('\n\n')

        while (boundary !== -1) {
          const block = buffer.slice(0, boundary).replace(/\r$/, '')
          buffer = buffer.slice(boundary + 2)

          await handleEventBlock(block)

          boundary = buffer.indexOf('\n\n')
        }
      }

      buffer += decoder.decode()

      if (buffer.trim()) {
        await handleEventBlock(buffer)
      }
    } catch (error) {
      streamHadError = true
      await reader.cancel().catch(() => undefined)
      throw error
    }

    if (shouldRefreshCart) {
      await refreshCart()
    }

    if (shouldRefreshRestaurants) {
      await refreshRestaurants()
    }

    if (!assistantText.trim() && !streamHadError) {
      updateAssistantMessage(
        assistantMessageId,
        'I have processed your request. What would you like to do next?',
      )
    }
  }

  // Human approvals remain in the frontend. The AI agent cannot place
  // orders or approve high-value checkout.
  async function handleChatMessage(rawText: string) {
    const text = rawText.trim()
    const lower = text.toLowerCase()

    if (!text) return

    if (preview && /^(no|nope|cancel|don't|do not)\b/.test(lower)) {
      setPreview(null)
      setOrderDetailsApproved(false)

      addAssistantMessage(
        'I have not placed the order. Your cart is still available to edit.',
      )

      return
    }

    if (
      preview &&
      /^(yes|yep|yeah|confirm|approve|place it|place order)\b/.test(lower)
    ) {
      if (preview.requires_high_value_confirmation && !orderDetailsApproved) {
        await approvePreview()
      } else if (preview.requires_high_value_confirmation) {
        await approveHighValueAndPlace()
      } else {
        await placePreviewedOrder()
      }

      return
    }

    // A new request after a preview invalidates the old approval state.
    if (preview) {
      setPreview(null)
      setOrderDetailsApproved(false)
    }

    await runAgentChat(text)
  }

  async function submitChat(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const text = draft.trim()

    if (!text || busy) return

    setDraft('')
    addUserMessage(text)
    setBusy(true)
    setPageError('')

    try {
      await handleChatMessage(text)
    } catch (error) {
      const message = error instanceof Error
        ? error.message
        : 'Something went wrong.'

      addAssistantMessage(message)
      setPageError(message)
    } finally {
      setBusy(false)
    }
  }

  function goTo(section: string) {
    setActiveNav(section)

    const target = document.getElementById(
      section === 'home'
        ? 'top'
        : section === 'discover'
          ? 'discover'
          : section === 'chat'
            ? 'chat'
            : section === 'cart'
              ? 'cart'
              : section === 'track'
                ? 'track'
                : 'account',
    )

    target?.scrollIntoView({
      behavior: 'smooth',
      block: 'start',
    })
  }

  if (authBooting) {
    return (
      <div className="loading-screen">
        <div className="loading-mark">t</div>
        <p>Opening Twiggy Genie…</p>
      </div>
    )
  }

  if (!user) {
    return (
      <div className="auth-page">
        <section
          className="auth-visual"
          style={{
            backgroundImage: `linear-gradient(90deg, rgba(5,14,12,.92) 0%, rgba(5,14,12,.48) 51%, rgba(5,14,12,.05) 100%), url(${genieHero})`,
          }}
        >
          <div className="brand-lockup">
            <span className="brand-symbol">t</span>
            <span>twiggy <i>genie</i></span>
          </div>

          <div className="auth-visual-copy">
            <span className="eyebrow">A LITTLE MAGIC. A LOT OF FLAVOUR.</span>
            <h1>Good food.<br /><em>Better experiences.</em></h1>
            <p>
              Discover your next favourite meal with a food concierge that
              remembers what matters to you.
            </p>
          </div>

          <div className="auth-visual-foot">
            DISCOVER · PERSONALISE · ORDER WITH CONFIDENCE
          </div>
        </section>

        <section className="auth-panel-wrap">
          <div className="auth-panel">
            <span className="eyebrow">YOUR TABLE IS READY</span>

            <h2>
              {authMode === 'login'
                ? 'Welcome back.'
                : 'Make yourself at home.'}
            </h2>

            <p className="auth-subtitle">
              {authMode === 'login'
                ? 'Sign in to continue where your cravings left off.'
                : 'Create your profile and make every recommendation count.'}
            </p>

            <form onSubmit={authenticate} className="auth-form">
              {authMode === 'signup' && (
                <label>
                  Full name
                  <input
                    required
                    value={form.name}
                    onChange={(event) =>
                      setForm({ ...form, name: event.target.value })
                    }
                    placeholder="Your name"
                    autoComplete="name"
                  />
                </label>
              )}

              <label>
                Email address
                <input
                  required
                  type="email"
                  value={form.email}
                  onChange={(event) =>
                    setForm({ ...form, email: event.target.value })
                  }
                  placeholder="you@example.com"
                  autoComplete="email"
                />
              </label>

              <label>
                Password
                <input
                  required
                  type="password"
                  minLength={8}
                  value={form.password}
                  onChange={(event) =>
                    setForm({ ...form, password: event.target.value })
                  }
                  placeholder="At least 8 characters"
                  autoComplete={
                    authMode === 'login' ? 'current-password' : 'new-password'
                  }
                />
              </label>

              {authMode === 'signup' && (
                <>
                  <div className="form-row">
                    <label>
                      City
                      <select
                        value={form.city}
                        onChange={(event) =>
                          setForm({ ...form, city: event.target.value })
                        }
                      >
                        {CITIES.map((city) => (
                          <option key={city}>{city}</option>
                        ))}
                      </select>
                    </label>

                    <label>
                      Diet
                      <select
                        value={form.diet}
                        onChange={(event) =>
                          setForm({
                            ...form,
                            diet: event.target.value as Diet,
                          })
                        }
                      >
                        {DIETS.map((diet) => (
                          <option key={diet} value={diet}>
                            {diet[0].toUpperCase() + diet.slice(1)}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <label>
                    Delivery address
                    <input
                      value={form.address}
                      onChange={(event) =>
                        setForm({ ...form, address: event.target.value })
                      }
                      placeholder={`${form.city} delivery area`}
                    />
                  </label>

                  <fieldset className="allergen-field">
                    <legend>Allergens to avoid</legend>

                    <div className="allergen-options">
                      {ALLERGEN_OPTIONS.map((allergen) => (
                        <label key={allergen} className="check-option">
                          <input
                            type="checkbox"
                            checked={form.allergens.includes(allergen)}
                            onChange={(event) =>
                              setForm((current) => ({
                                ...current,
                                allergens: event.target.checked
                                  ? [...current.allergens, allergen]
                                  : current.allergens.filter(
                                      (item) => item !== allergen,
                                    ),
                              }))
                            }
                          />
                          <span>{allergen.replace('_', ' ')}</span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                </>
              )}

              {authError && (
                <div className="inline-error" role="alert">
                  {authError}
                </div>
              )}

              <button
                className="primary-button auth-submit"
                type="submit"
                disabled={authBusy}
              >
                {authBusy
                  ? 'Please wait…'
                  : authMode === 'login'
                    ? 'Sign in'
                    : 'Create account'}
                <span>↗</span>
              </button>
            </form>

            <div className="auth-switch">
              {authMode === 'login'
                ? 'New to Twiggy?'
                : 'Already have an account?'}
              {' '}
              <button
                type="button"
                onClick={() => {
                  setAuthMode(authMode === 'login' ? 'signup' : 'login')
                  setAuthError('')
                }}
              >
                {authMode === 'login' ? 'Create an account' : 'Sign in'}
              </button>
            </div>

            <div className="auth-divider"><span>OR</span></div>

            <button
              className="secondary-button demo-button"
              type="button"
              onClick={() => void startEvaluationDemo()}
              disabled={authBusy}
            >
              Continue with evaluation demo <span>↗</span>
            </button>

            <p className="auth-note">
              Demo access creates a fresh evaluation profile for testing.
            </p>
          </div>
        </section>
      </div>
    )
  }

  return (
    <div className="app-shell" id="top">
      <aside className="sidebar">
        <div className="brand-lockup">
          <span className="brand-symbol">t</span>
          <span>twiggy <i>genie</i></span>
        </div>

        <nav className="side-nav" aria-label="Main navigation">
          {[
            ['home', '⌂', 'Home'],
            ['discover', '⌕', 'Discover'],
            ['chat', '◉', 'Chat'],
            ['cart', '🛒', 'Cart'],
            ['track', '◷', 'Track order'],
            ['account', '◇', 'Account'],
          ].map(([id, icon, label]) => (
            <button
              key={id}
              className={activeNav === id ? 'active' : ''}
              onClick={() => goTo(id)}
            >
              <span className="nav-icon">{icon}</span>
              {label}
              {id === 'cart' && !!cart?.items?.length && (
                <b className="nav-count">
                  {cart.items.reduce(
                    (sum, item) => sum + item.quantity,
                    0,
                  )}
                </b>
              )}
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="sidebar-motto">
            Good food.<br /><em>Better experiences.</em>
          </div>

          <div className="sidebar-art">
            <span className="art-orbit" />
            <span className="art-cloche">♧</span>
            <span className="art-spark">✦</span>
          </div>

          <div className="sidebar-footer">
            <span>MADE FOR YOUR MOOD</span>
            <span>TWIGGY GENIE · 01</span>
          </div>
        </div>
      </aside>

      <div className="main-column">
        <header className="topbar">
          <div className="mobile-brand">
            <span className="brand-symbol">t</span> twiggy <i>genie</i>
          </div>

          <div className="connection-pill">
            <span className={`connection-dot ${mcpReady ? 'online' : 'offline'}`} />
            {mcpReady
              ? `MCP Connected · ${toolNames.length} tools`
              : 'MCP disconnected'}
          </div>

          <div className="topbar-user">
            <div className="user-avatar">{initials(user)}</div>
            <div className="user-summary">
              <strong>{user.name || 'Guest'}</strong>
              <span>{user.city} · {user.diet}</span>
            </div>
            <button
              className="icon-button signout-button"
              onClick={() => void logout()}
              title="Sign out"
            >
              ↗
            </button>
          </div>
        </header>

        <main className="dashboard">
          <section
            className="hero-banner"
            style={{
              backgroundImage: `linear-gradient(90deg, rgba(8,17,15,.96) 0%, rgba(8,17,15,.74) 43%, rgba(8,17,15,.05) 78%), url(${genieHero})`,
            }}
          >
            <div className="hero-copy">
              <span className="eyebrow">YOUR PERSONAL FOOD CONCIERGE</span>
              <h1>Good food. <em>Better experiences.</em></h1>
              <p>
                Your cravings, preferences and ordering experience in one
                intelligent workspace.
              </p>

              <form className="hero-prompt" onSubmit={submitChat}>
                <span className="prompt-spark">✦</span>
                <input
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  placeholder="What are you in the mood for today?"
                  disabled={!mcpReady || busy}
                />
                <button
                  type="submit"
                  disabled={!mcpReady || busy || !draft.trim()}
                  aria-label="Ask Genie"
                >
                  →
                </button>
              </form>

              <div className="hero-chips">
                <button onClick={() => void refreshRestaurants('South Indian')}>
                  Find South Indian
                </button>
                <button onClick={() => void refreshRestaurants('North Indian')}>
                  North Indian favourites
                </button>
                <button onClick={() => void refreshCart()}>
                  Check my cart
                </button>
              </div>
            </div>
          </section>

          <section className="surface smart-picks" aria-labelledby="smart-picks-heading">
            <div className="smart-picks-heading">
              <div>
                <span className="eyebrow">PERSONALIZED FOR THIS MOMENT</span>
                <h2 id="smart-picks-heading">Smart Picks</h2>
                {smartPicks ? (
                  <p>
                    {smartPicks.message} · {smartPicks.context.city}
                  </p>
                ) : (
                  <p>Finding suitable picks for {user.city}.</p>
                )}
              </div>

              <button
                type="button"
                className="secondary-button small-button smart-refresh"
                onClick={() => void refreshSmartPicks()}
                disabled={smartLoading}
                aria-label="Refresh Smart Picks"
              >
                {smartLoading ? 'Refreshing…' : 'Refresh'}
              </button>
            </div>

            {smartLoading && !smartPicks && (
              <div className="smart-picks-grid smart-picks-loading" aria-live="polite">
                {[0, 1, 2].map((item) => (
                  <div className="smart-skeleton" key={item} aria-hidden="true">
                    <span />
                    <span />
                    <span />
                  </div>
                ))}
              </div>
            )}

            {smartError && (
              <div className="smart-picks-error" role="alert">
                <div>
                  <strong>Smart Picks unavailable</strong>
                  <p>{smartError}</p>
                </div>
                <button
                  type="button"
                  className="secondary-button small-button"
                  onClick={() => void refreshSmartPicks()}
                  disabled={smartLoading}
                >
                  Retry
                </button>
              </div>
            )}

            {smartPicks && (
              <>
                <div className="smart-context">
                  <span className="smart-meal">{smartPicks.context.label}</span>
                  <span>{smartPicks.context.local_time} IST</span>
                  <span>{smartPicks.context.city}</span>
                  {smartPicks.weather.status === 'available' ? (
                    <span className={`smart-weather ${smartPicks.weather.condition}`}>
                      {smartPicks.weather.description}
                      {smartPicks.weather.temperature_c !== null &&
                        ` · ${Math.round(smartPicks.weather.temperature_c)}°C`}
                      {smartPicks.weather.apparent_temperature_c !== null &&
                        ` (feels ${Math.round(smartPicks.weather.apparent_temperature_c)}°C)`}
                    </span>
                  ) : (
                    <span className="smart-weather unavailable">
                      Weather unavailable · time-based picks
                    </span>
                  )}
                </div>

                {smartPicks.recommendations.length === 0 ? (
                  <div className="smart-empty">
                    <strong>No matching picks right now</strong>
                    <p>Try refreshing or browse the restaurant menu for more options.</p>
                  </div>
                ) : (
                  <div className="smart-picks-grid">
                    {smartPicks.recommendations.map((recommendation) => (
                      <article className="smart-card" key={`${recommendation.dish.id}-${recommendation.restaurant.id}`}>
                        <div className="smart-card-top">
                          <span className={`diet-mark ${recommendation.dish.veg_type}`}>
                            {recommendation.dish.veg_type === 'veg'
                              ? 'Veg'
                              : recommendation.dish.veg_type === 'egg'
                                ? 'Egg'
                                : 'Non-veg'}
                          </span>
                          <strong>{money(recommendation.dish.price)}</strong>
                        </div>
                        <h3>{recommendation.dish.name}</h3>
                        <p className="smart-restaurant">
                          {recommendation.restaurant.name}
                          {recommendation.restaurant.cuisine
                            ? ` · ${recommendation.restaurant.cuisine}`
                            : ''}
                        </p>
                        <div className="smart-card-meta">
                          <span>★ {recommendation.dish.rating.toFixed(1)}</span>
                          <span>Restaurant {recommendation.restaurant.rating.toFixed(1)}</span>
                        </div>
                        <p className="smart-reason">{recommendation.reason}</p>
                        <button
                          type="button"
                          className="text-button smart-menu-button"
                          onClick={() => void openMenu({
                            id: recommendation.restaurant.id,
                            name: recommendation.restaurant.name,
                            city: smartPicks.context.city,
                            cuisine: recommendation.restaurant.cuisine,
                            rating: recommendation.restaurant.rating,
                            is_open: true,
                          })}
                        >
                          View Menu
                        </button>
                      </article>
                    ))}
                  </div>
                )}

                {smartPicks.weather.attribution_url && (
                  <a
                    className="weather-attribution"
                    href={smartPicks.weather.attribution_url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Weather data: {smartPicks.weather.source}
                  </a>
                )}
              </>
            )}
          </section>

          {!mcpReady && (
            <div className="connection-warning">
              <strong>Ordering tools are offline.</strong>
              <span>
                {mcpError ||
                  'Reconnect to the MCP server to use restaurant and cart tools.'}
              </span>
              <button
                className="secondary-button small-button"
                onClick={() => token && void connectMcp(token)}
              >
                Reconnect
              </button>
            </div>
          )}

          {pageError && (
            <div className="page-error" role="alert">
              <span>{pageError}</span>
              <button
                onClick={() => setPageError('')}
                aria-label="Dismiss error"
              >
                ×
              </button>
            </div>
          )}

          <div className="workspace-grid">
            <section className="surface discovery-panel" id="discover">
              <div className="panel-heading">
                <div>
                  <span className="eyebrow">01 / DISCOVER</span>
                  <h2>Restaurants for you</h2>
                  <p>⌖ Open now in {user.city}</p>
                </div>
                <span className="count-pill">{restaurants.length} found</span>
              </div>

              <form
                className="search-form"
                onSubmit={(event) => {
                  event.preventDefault()
                  void refreshRestaurants(restaurantQuery)
                }}
              >
                <span className="search-glyph">⌕</span>
                <input
                  value={restaurantQuery}
                  onChange={(event) => setRestaurantQuery(event.target.value)}
                  placeholder="Search a cuisine or craving…"
                />
                <button type="submit" disabled={restaurantLoading}>
                  {restaurantLoading ? '…' : 'Search'}
                </button>
              </form>

              <div className="cuisine-filters">
                <button
                  className={!activeCuisine ? 'selected' : ''}
                  onClick={() => void refreshRestaurants('')}
                >
                  All
                </button>

                {CUISINES.map((cuisine) => (
                  <button
                    key={cuisine}
                    className={
                      activeCuisine.toLowerCase() === cuisine.toLowerCase()
                        ? 'selected'
                        : ''
                    }
                    onClick={() => {
                      setRestaurantQuery(cuisine)
                      void refreshRestaurants(cuisine)
                    }}
                  >
                    {cuisine}
                  </button>
                ))}
              </div>

              <div className="restaurant-grid">
                {restaurantLoading && (
                  <div className="empty-state">Finding open restaurants…</div>
                )}

                {!restaurantLoading && restaurants.length === 0 && (
                  <div className="empty-state">
                    No restaurants found. Try another cuisine or clear the filter.
                  </div>
                )}

                {restaurants.slice(0, 8).map((restaurant, index) => (
                  <article
                    className={`restaurant-card ${
                      activeRestaurant?.id === restaurant.id ? 'selected' : ''
                    }`}
                    key={restaurant.id}
                  >
                    <div className={`restaurant-art art-${index % 5}`}>
                      <span className="restaurant-food-glyph">
                        {cuisineGlyph(restaurant.cuisine)}
                      </span>
                      <span className="open-tag"><i /> Open</span>
                    </div>

                    <div className="restaurant-card-copy">
                      <strong>{restaurant.name}</strong>
                      <span>
                        {restaurant.cuisine || 'Local favourites'}
                        {' '}
                        <b>· ★ {Number(restaurant.rating ?? 0).toFixed(1)}</b>
                      </span>
                      <small>
                        ◷ {restaurant.estimated_delivery?.total_minutes ?? '—'} min
                        {' '}
                        <i />
                        {' '}
                        {money(restaurant.min_dish_price)}–
                        {money(restaurant.max_dish_price)}
                      </small>

                      <button
                        className="restaurant-open"
                        onClick={() => void openMenu(restaurant)}
                        disabled={!mcpReady}
                        aria-label={`Open ${restaurant.name} menu`}
                      >
                        →
                      </button>
                    </div>
                  </article>
                ))}
              </div>

              {activeRestaurant && (
                <div className="menu-section">
                  <div className="menu-heading">
                    <div>
                      <span className="eyebrow">
                        MENU / {activeRestaurant.cuisine}
                      </span>
                      <h3>{activeRestaurant.name}</h3>
                    </div>

                    <button
                      className="text-button"
                      onClick={() => {
                        setActiveRestaurant(null)
                        setMenuDishes([])
                      }}
                    >
                      Close ×
                    </button>
                  </div>

                  {menuLoading && (
                    <div className="empty-state">Loading safe menu…</div>
                  )}

                  {!menuLoading && menuDishes.length === 0 && (
                    <div className="empty-state">
                      No safe dishes are available for this menu.
                    </div>
                  )}

                  {menuDishes.slice(0, 14).map((dish) => (
                    <div className="dish-row" key={dish.id}>
                      <div className="dish-mark">
                        {dish.veg_type === 'veg' ? 'V' : '•'}
                      </div>

                      <div className="dish-info">
                        <strong>{dish.name}</strong>
                        <span>
                          {dish.jain_friendly
                            ? 'Jain friendly'
                            : dish.veg_type || 'Menu item'}
                          {dish.allergens?.length
                            ? ` · ${dish.allergens.join(', ')}`
                            : ''}
                        </span>
                      </div>

                      <strong className="dish-price">
                        {money(dish.price)}
                      </strong>

                      <button
                        className="add-button"
                        onClick={() => void addDish(dish)}
                        disabled={busy || !mcpReady}
                      >
                        +
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="surface genie-panel" id="chat">
              <div className="panel-heading genie-heading">
                <div>
                  <span className="eyebrow">02 / YOUR ASSISTANT</span>
                  <h2>Chat with Genie</h2>
                  <p>AI-powered ordering · live MCP tools</p>
                </div>
                <span className="genie-orb">✦</span>
              </div>

              <div className="message-list" aria-live="polite">
                {messages.map((message) => (
                  <div
                    className={`message-row ${message.role}`}
                    key={message.id}
                  >
                    <div className="message-avatar">
                      {message.role === 'assistant' ? 'g' : initials(user)}
                    </div>

                    <div className="message-bubble">
                      <span className="message-author">
                        {message.role === 'assistant' ? 'GENIE' : 'YOU'}
                      </span>
                      <p>{message.text}</p>
                    </div>
                  </div>
                ))}

                {busy && (
                  <div className="typing-row">
                    <span /><span /><span /> Genie is thinking
                  </div>
                )}

                <div ref={messageEndRef} />
              </div>

              <div className="quick-prompts">
                <button
                  onClick={() => void refreshRestaurants('South Indian')}
                  disabled={busy}
                >
                  Find South Indian
                </button>
                <button onClick={() => void refreshCart()} disabled={busy}>
                  View cart
                </button>
                <button
                  onClick={() => void createOrderPreview()}
                  disabled={busy}
                >
                  Preview order
                </button>
              </div>

              <form className="chat-form" onSubmit={submitChat}>
                <span className="prompt-spark">✦</span>
                <input
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  placeholder="Ask Genie anything…"
                  disabled={!mcpReady || busy}
                />
                <button
                  type="submit"
                  disabled={!mcpReady || busy || !draft.trim()}
                  aria-label="Send message"
                >
                  ↑
                </button>
              </form>

              <div className="guided-note">
                Streaming AI assistant · protected checkout · dietary
                restrictions enforced by the commerce backend.
              </div>

              <div className="tool-trace">
                <div className="trace-heading">
                  <strong>LIVE TOOL ACTIVITY</strong>
                  <span>{toolTraces.length} recent calls</span>
                </div>

                {toolTraces.length === 0 && (
                  <p className="trace-empty">
                    Your tool calls will appear here.
                  </p>
                )}

                {toolTraces.slice(0, 4).map((trace) => (
                  <div className="trace-row" key={trace.id}>
                    <span className={`trace-status ${trace.status}`} />
                    <div>
                      <strong>
                        {TOOL_LABELS[trace.name] ?? trace.name}
                      </strong>
                      <small>
                        {trace.args === '{}' ? 'No arguments' : trace.args}
                      </small>
                    </div>
                    <span className="trace-result">
                      {trace.status === 'running'
                        ? 'Running'
                        : trace.status === 'success'
                          ? 'Done'
                          : 'Error'}
                    </span>
                  </div>
                ))}
              </div>
            </section>

            <aside className="cart-column" id="cart">
              <section className="surface cart-panel">
                <div className="panel-heading">
                  <div>
                    <span className="eyebrow">03 / YOUR ORDER</span>
                    <h2>Your cart</h2>
                    <p>{cart?.restaurant?.name || 'Ready when you are'}</p>
                  </div>

                  <span className="cart-count">
                    {cart?.items?.reduce(
                      (sum, item) => sum + item.quantity,
                      0,
                    ) ?? 0}
                  </span>
                </div>

                {!cart?.items?.length && (
                  <div className="cart-empty">
                    <div className="empty-basket">＋</div>
                    <strong>Your cart is waiting</strong>
                    <p>Choose a restaurant and add a dish to get started.</p>
                  </div>
                )}

                {!!cart?.items?.length && (
                  <>
                    <div className="cart-items">
                      {cart.items.map((item) => (
                        <div className="cart-item" key={item.dish_id}>
                          <div className="cart-item-art">
                            {cuisineGlyph(
                              activeRestaurant?.cuisine || cart.restaurant?.name,
                            )}
                          </div>

                          <div className="cart-item-main">
                            <strong>{item.name}</strong>
                            <small>{money(item.unit_price)} each</small>

                            <div className="quantity-control">
                              <button
                                onClick={() =>
                                  void setCartQuantity(
                                    item,
                                    Math.max(0, item.quantity - 1),
                                  )
                                }
                                disabled={busy}
                                aria-label={`Decrease ${item.name}`}
                              >
                                −
                              </button>

                              <span>{item.quantity}</span>

                              <button
                                onClick={() =>
                                  void setCartQuantity(
                                    item,
                                    Math.min(20, item.quantity + 1),
                                  )
                                }
                                disabled={busy || item.quantity >= 20}
                                aria-label={`Increase ${item.name}`}
                              >
                                +
                              </button>
                            </div>
                          </div>

                          <strong className="cart-line-total">
                            {money(item.unit_price * item.quantity)}
                          </strong>
                        </div>
                      ))}
                    </div>

                    <div className="cart-totals">
                      <div>
                        <span>Subtotal</span>
                        <strong>{money(cart.subtotal)}</strong>
                      </div>
                      <div>
                        <span>Delivery fee ⓘ</span>
                        <strong>{money(cart.delivery_fee ?? 0)}</strong>
                      </div>
                      <div className="grand-total">
                        <span>Total</span>
                        <strong>{money(cart.total)}</strong>
                      </div>
                    </div>

                    {cart.estimated_delivery?.total_minutes && (
                      <div className="delivery-note">
                        ◷ Estimated delivery ·{' '}
                        {cart.estimated_delivery.total_minutes} minutes
                      </div>
                    )}

                    {!!cart.violations?.length && (
                      <div className="inline-error">
                        Cart validation: {cart.violations.join(', ')}
                      </div>
                    )}

                    <button
                      className="primary-button checkout-button"
                      onClick={() => void createOrderPreview()}
                      disabled={busy || !mcpReady}
                    >
                      Review order <span>→</span>
                    </button>
                  </>
                )}

                {preview && (
                  <div className="approval-card">
                    <span className="eyebrow">ORDER PREVIEW</span>
                    <div className="approval-total">
                      {money(preview.total)}
                    </div>

                    <p>
                      {preview.items?.length ?? 0} item type(s) ·{' '}
                      {preview.restaurant?.name ?? 'Selected restaurant'}
                    </p>

                    {preview.requires_high_value_confirmation ? (
                      <>
                        <div className="approval-warning">
                          This order is above ₹2,000 and needs two separate
                          approvals.
                        </div>

                        {!orderDetailsApproved ? (
                          <button
                            className="primary-button checkout-button"
                            onClick={() => void approvePreview()}
                            disabled={busy}
                          >
                            Approve order details
                          </button>
                        ) : (
                          <button
                            className="primary-button checkout-button"
                            onClick={() => void approveHighValueAndPlace()}
                            disabled={busy}
                          >
                            Approve additional amount & place
                          </button>
                        )}
                      </>
                    ) : (
                      <button
                        className="primary-button checkout-button"
                        onClick={() => void approvePreview()}
                        disabled={busy}
                      >
                        Approve & place order
                      </button>
                    )}

                    <button
                      className="text-button cancel-preview"
                      onClick={() => {
                        setPreview(null)
                        setOrderDetailsApproved(false)
                        addAssistantMessage(
                          'Order preview dismissed. Your cart has not been submitted.',
                        )
                      }}
                    >
                      Not now
                    </button>
                  </div>
                )}

                <div className="cart-safety">
                  <span className="safety-check">✓</span>
                  <span>
                    Diet and allergen restrictions are rechecked by the
                    commerce backend.
                  </span>
                </div>
              </section>

              {latestOrder && (
                <section className="surface latest-order" id="track">
                  <span className="eyebrow">LATEST ORDER</span>
                  <strong>{latestOrder.order_number}</strong>
                  <div>
                    <span>{latestOrder.status}</span>
                    <b>{money(latestOrder.total)}</b>
                  </div>
                  <button
                    className="secondary-button small-button"
                    onClick={() => void trackLatestOrder()}
                    disabled={busy}
                  >
                    Track order ↗
                  </button>
                </section>
              )}

              {!latestOrder && (
                <section className="surface safety-card">
                  <span className="safety-check">✓</span>
                  <div>
                    <strong>Order with confidence</strong>
                    <p>
                      Your saved diet and allergen restrictions are checked
                      again at checkout.
                    </p>
                  </div>
                </section>
              )}

              <section className="surface account-card" id="account">
                <span className="eyebrow">YOUR PROFILE</span>

                <div className="account-profile">
                  <div className="user-avatar">{initials(user)}</div>
                  <div>
                    <strong>{user.name || user.email || 'Guest'}</strong>
                    <span>{user.city} · {user.diet}</span>
                  </div>
                </div>

                <div className="profile-tags">
                  <span>{user.diet}</span>
                  {user.allergens.map((allergen) => (
                    <span key={allergen}>
                      Avoid {allergen.replace('_', ' ')}
                    </span>
                  ))}
                </div>

                <button className="text-button" onClick={() => void logout()}>
                  Sign out ↗
                </button>
              </section>
            </aside>
          </div>

          <footer className="app-footer">
            <span>✦ TWIGGY GENIE</span>
            <span>
              COMMERCE API · MCP STREAMABLE HTTP · AI AGENT · PROTECTED CHECKOUT
            </span>
          </footer>
        </main>
      </div>
    </div>
  )
}

export default App
