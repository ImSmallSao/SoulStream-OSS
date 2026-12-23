import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export const useAuthStore = create(
  persist(
    (set, get) => ({
      token: null,
      user: null,
      isAuthenticated: false,

      setAuth: (token, user) => {
        set({ token, user, isAuthenticated: true })
      },

      setUser: (user) => {
        set({ user: { ...get().user, ...user } })
      },

      logout: () => {
        set({ token: null, user: null, isAuthenticated: false })
      },

      getToken: () => get().token,
      getRole: () => get().user?.role || 'user',
      isAdmin: () => get().user?.role === 'admin',
      isReviewer: () => ['reviewer', 'admin'].includes(get().user?.role),
    }),
    {
      name: 'soulstream-auth',
    }
  )
)
