"use client";

import { useParams } from "next/navigation";
import { Suspense } from "react";
import { Loading } from "./ui";

function Read({ render }: { render: (id: string) => React.ReactNode }) {
  const { id } = useParams<{ id: string }>();
  return render(id);
}

/** Lit le segment `[id]` de l'URL. Le `Suspense` est exigé par Next pour les paramètres connus seulement à l'exécution. */
export function WithRouteId({ render }: { render: (id: string) => React.ReactNode }) {
  return (
    <Suspense fallback={<Loading />}>
      <Read render={render} />
    </Suspense>
  );
}
