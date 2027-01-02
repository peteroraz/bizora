import type { BookCollectionView, BookListPerson, BookListView, CollectionDueView, CollectionPeriodView } from "@bizora/contracts";

export type CollectionDetail = BookCollectionView & {
  periods: (CollectionPeriodView & { id: string })[];
  period: CollectionPeriodView | null;
  dues: CollectionDueView[];
};
export type ListDetail = { id: string; name: string; people: BookListPerson[] };
export type { BookCollectionView, BookListView, CollectionDueView };
