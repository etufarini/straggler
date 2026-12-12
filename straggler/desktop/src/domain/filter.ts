export function textFilter(query: string) {
  const terms = query.toLowerCase().match(/\S+/g);
  if (!terms) return () => true;
  return (text: string) => {
    const normalized = text.toLowerCase();
    return terms.every((term) => normalized.includes(term));
  };
}
