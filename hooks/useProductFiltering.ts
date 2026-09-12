import { useMemo } from 'react';

export interface Product {
  id: string;
  name: string;
  price: number;
  category: string;
  image?: string;
  available: boolean;
}

/**
 * Hook for memoized product filtering and searching
 * Prevents unnecessary re-renders when products haven't changed
 */
export const useProductFiltering = (
  products: Product[],
  searchQuery: string,
  selectedCategory: string | null
) => {
  const filteredProducts = useMemo(() => {
    let result = [...products];

    // Filter by category
    if (selectedCategory) {
      result = result.filter(p => p.category === selectedCategory);
    }

    // Filter by availability
    result = result.filter(p => p.available);

    // Search by name
    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase();
      result = result.filter(p => p.name.toLowerCase().includes(query));
    }

    return result;
  }, [products, searchQuery, selectedCategory]);

  // Get unique categories for filtering
  const categories = useMemo(() => {
    return Array.from(new Set(products.map(p => p.category)));
  }, [products]);

  // Check if any results
  const hasResults = filteredProducts.length > 0;

  return {
    filteredProducts,
    categories,
    hasResults,
    resultCount: filteredProducts.length,
  };
};
