export const find = <T extends HTMLElement = HTMLElement>(selector: string) =>
  document.querySelector<T>(selector)!;

type Child = Node | string | null | undefined | false;

/** Makes an element. Text goes in as text, so nothing in a letter can be code. */
export function make<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> & {
    data?: Record<string, string>;
  } = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const { data, ...rest } = props;
  const element = Object.assign(document.createElement(tag), rest);
  Object.assign(element.dataset, data);
  element.append(
    ...children.filter((child): child is Node | string => Boolean(child)),
  );
  return element;
}

/** Shows a message as Slack does: *bold*, <link|text>, and signs written as &lt; */
export function slackText(text: string): Node[] {
  const plain = (part: string) =>
    part
      .replaceAll("&lt;", "<")
      .replaceAll("&gt;", ">")
      .replaceAll("&amp;", "&");
  return text
    .split(/(\*[^*\n]+\*|<https?:[^|>]+\|[^>]+>)/)
    .filter(Boolean)
    .map((part) => {
      if (/^\*.+\*$/.test(part))
        return make("strong", {}, plain(part.slice(1, -1)));
      const link = part.match(/^<(https?:[^|>]+)\|([^>]+)>$/);
      if (link) return make("u", { title: link[1]! }, link[2]!);
      return document.createTextNode(plain(part));
    });
}
