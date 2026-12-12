import { createRouter, createWebHistory } from 'vue-router'
import HomeView from '../views/HomeView.vue'

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    {
      path: '/',
      name: 'home',
      component: HomeView
    },
    {
      // Static per-satellite pages (see scripts/generate-satellite-pages.js)
      // /satellite/<id>/ and /satellite/<id>/<slug>.html (the slug is ignored)
      path: '/satellite/:id/:slug?',
      name: 'satellite',
      component: HomeView
    },
    {
      // Static FM satellites list; opens the map with the FM filter on
      path: '/fm-satellites',
      name: 'fm-satellites',
      component: HomeView
    },
    {
      path: '/:pathMatch(.*)*',
      redirect: '/'
    }
  ]
})

export default router 