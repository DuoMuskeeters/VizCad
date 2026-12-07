import type { Locale } from '#/i18n/locales'
import { BLOG_DESCRIPTION } from './head'

/**
 * Frame texts of the blog pages (labels around the stored posts), in code for all five locales like the legal pages'
 * (`legal/texts.ts`): the blog itself is English only for now (D9), but its 404 and error pages render under every
 * locale's URL, and the URL decides the language (K2, C-M5). Page chunk only. Moving them into the CMS `blog` group is
 * the same open item as the legal texts (docs/12 "6e uygulama notları").
 */
export interface BlogTexts {
  readonly blog: string
  readonly blogPage: (page: number) => string
  readonly description: string
  readonly rss: string
  readonly empty: string
  readonly goToBlog: string
  readonly pages: string
  readonly newer: string
  readonly older: string
  readonly pageOf: (page: number, pages: number) => string
  readonly home: string
  readonly contents: string
  readonly tags: string
  readonly aboutAuthor: string
  readonly related: string
  readonly updated: string
  readonly readTime: (minutes: number) => string
  readonly profiles: string
  readonly posts: string
  readonly removedTitle: string
  readonly removedBody: string
  readonly postError: string
  readonly listError: string
}

const en: BlogTexts = {
  blog: 'Blog',
  blogPage: (page) => `Blog · page ${page}`,
  description: BLOG_DESCRIPTION,
  rss: 'RSS feed',
  empty: 'No posts yet.',
  goToBlog: 'Go to the blog',
  pages: 'Pages',
  newer: 'Newer posts',
  older: 'Older posts',
  pageOf: (page, pages) => `Page ${page} of ${pages}`,
  home: 'Home',
  contents: 'Contents',
  tags: 'Tags',
  aboutAuthor: 'About the author',
  related: 'Related posts',
  updated: 'Updated',
  readTime: (minutes) => `${minutes} min read`,
  profiles: 'Profiles',
  posts: 'Posts',
  removedTitle: 'This post was removed',
  removedBody: 'It is no longer published.',
  postError: 'We could not load this post. Try again in a moment.',
  listError: 'We could not load the blog. Try again in a moment.',
}

const tr: BlogTexts = {
  blog: 'Blog',
  blogPage: (page) => `Blog · sayfa ${page}`,
  description: '3B CAD dosyalarını görüntüleme, paylaşma ve inceleme üzerine rehberler ve notlar.',
  rss: 'RSS akışı',
  empty: 'Henüz yazı yok.',
  goToBlog: 'Bloga git',
  pages: 'Sayfalar',
  newer: 'Daha yeni yazılar',
  older: 'Daha eski yazılar',
  pageOf: (page, pages) => `Sayfa ${page} / ${pages}`,
  home: 'Ana sayfa',
  contents: 'İçindekiler',
  tags: 'Etiketler',
  aboutAuthor: 'Yazar hakkında',
  related: 'İlgili yazılar',
  updated: 'Güncellendi',
  readTime: (minutes) => `${minutes} dk okuma`,
  profiles: 'Profiller',
  posts: 'Yazılar',
  removedTitle: 'Bu yazı kaldırıldı',
  removedBody: 'Artık yayında değil.',
  postError: 'Bu yazıyı yükleyemedik. Birazdan tekrar dene.',
  listError: 'Blogu yükleyemedik. Birazdan tekrar dene.',
}

const de: BlogTexts = {
  blog: 'Blog',
  blogPage: (page) => `Blog · Seite ${page}`,
  description: 'Anleitungen und Notizen zum Ansehen, Teilen und Prüfen von 3D-CAD-Dateien.',
  rss: 'RSS-Feed',
  empty: 'Noch keine Beiträge.',
  goToBlog: 'Zum Blog',
  pages: 'Seiten',
  newer: 'Neuere Beiträge',
  older: 'Ältere Beiträge',
  pageOf: (page, pages) => `Seite ${page} von ${pages}`,
  home: 'Startseite',
  contents: 'Inhalt',
  tags: 'Schlagwörter',
  aboutAuthor: 'Über den Autor',
  related: 'Ähnliche Beiträge',
  updated: 'Aktualisiert',
  readTime: (minutes) => `${minutes} Min. Lesezeit`,
  profiles: 'Profile',
  posts: 'Beiträge',
  removedTitle: 'Dieser Beitrag wurde entfernt',
  removedBody: 'Er ist nicht mehr veröffentlicht.',
  postError: 'Wir konnten diesen Beitrag nicht laden. Versuche es gleich noch einmal.',
  listError: 'Wir konnten den Blog nicht laden. Versuche es gleich noch einmal.',
}

const es: BlogTexts = {
  blog: 'Blog',
  blogPage: (page) => `Blog · página ${page}`,
  description: 'Guías y notas sobre cómo ver, compartir y revisar archivos CAD 3D.',
  rss: 'Feed RSS',
  empty: 'Todavía no hay artículos.',
  goToBlog: 'Ir al blog',
  pages: 'Páginas',
  newer: 'Artículos más recientes',
  older: 'Artículos anteriores',
  pageOf: (page, pages) => `Página ${page} de ${pages}`,
  home: 'Inicio',
  contents: 'Contenido',
  tags: 'Etiquetas',
  aboutAuthor: 'Sobre el autor',
  related: 'Artículos relacionados',
  updated: 'Actualizado',
  readTime: (minutes) => `${minutes} min de lectura`,
  profiles: 'Perfiles',
  posts: 'Artículos',
  removedTitle: 'Este artículo se eliminó',
  removedBody: 'Ya no está publicado.',
  postError: 'No pudimos cargar este artículo. Inténtalo de nuevo en un momento.',
  listError: 'No pudimos cargar el blog. Inténtalo de nuevo en un momento.',
}

const fr: BlogTexts = {
  blog: 'Blog',
  blogPage: (page) => `Blog · page ${page}`,
  description: 'Guides et notes pour afficher, partager et relire des fichiers CAO 3D.',
  rss: 'Flux RSS',
  empty: 'Aucun article pour le moment.',
  goToBlog: 'Aller au blog',
  pages: 'Pages',
  newer: 'Articles plus récents',
  older: 'Articles plus anciens',
  pageOf: (page, pages) => `Page ${page} sur ${pages}`,
  home: 'Accueil',
  contents: 'Sommaire',
  tags: 'Étiquettes',
  aboutAuthor: 'À propos de l’auteur',
  related: 'Articles similaires',
  updated: 'Mis à jour',
  readTime: (minutes) => `${minutes} min de lecture`,
  profiles: 'Profils',
  posts: 'Articles',
  removedTitle: 'Cet article a été supprimé',
  removedBody: 'Il n’est plus publié.',
  postError: 'Nous n’avons pas pu charger cet article. Réessayez dans un instant.',
  listError: 'Nous n’avons pas pu charger le blog. Réessayez dans un instant.',
}

export const BLOG_TEXTS: Readonly<Record<Locale, BlogTexts>> = { en, tr, de, es, fr }
