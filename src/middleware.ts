import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
const protectedPrefixes = ['/dashboard','/projects','/tasks','/finance','/contracts','/procurement','/inventory','/documents','/reports','/settings','/notifications','/clients','/employees','/admin'];
export async function middleware(request: NextRequest) {
  let response = NextResponse.next({ request });
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { cookies: { getAll: () => request.cookies.getAll(),
        setAll: (list) => { list.forEach(({name,value}) => request.cookies.set(name,value));
          response = NextResponse.next({ request });
          list.forEach(({name,value,options}) => response.cookies.set(name,value,options)); } } },
  );
  const { data: { user } } = await supabase.auth.getUser();
  const path = request.nextUrl.pathname;
  if (!user && protectedPrefixes.some(p => path.startsWith(p))) {
    return NextResponse.redirect(new URL('/login', request.url));
  }
  if (user && (path === '/login' || path === '/register')) {
    return NextResponse.redirect(new URL('/dashboard', request.url));
  }
  return response;
}
// PWA assets and the public offline page bypass auth middleware entirely.
export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico|logo.png|hero.webp|manifest.webmanifest|sw.js|icons/|offline).*)'] };
