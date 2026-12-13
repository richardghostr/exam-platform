import { NextResponse, type NextRequest } from "next/server";

/**
 * Confort de navigation uniquement : sans cookie de session, on renvoie vers /login avant d'afficher
 * un espace protégé. La sécurité réelle est appliquée par l'API sur chaque requête.
 */
export function proxy(request: NextRequest) {
  if (!request.cookies.has("examsafe_session")) {
    const url = new URL("/login", request.url);
    url.searchParams.set("next", request.nextUrl.pathname);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/admin/:path*", "/teacher/:path*", "/student/:path*", "/platform/:path*", "/account/:path*", "/no-organization"],
};
