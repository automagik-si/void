/** A stand-in: the real live page (same name, same props) comes with its own change. */
export function LivePage({ url, title }: { url: string; title: string }) {
  return <iframe className="cr-page" src={url} title={title} sandbox="allow-scripts" />;
}
