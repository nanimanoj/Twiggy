import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";

import { apiRequest } from "../lib/apiClient";
import type { CartResponse } from "../types/api";
import { useAuth } from "./AuthContext";

interface CartContextValue {
  cart: CartResponse | null;
  isLoading: boolean;
  isDrawerOpen: boolean;
  setDrawerOpen: (open: boolean) => void;
  refreshCart: () => Promise<CartResponse | null>;
  addItem: (dishId: string, quantity?: number, replaceCart?: boolean) => Promise<CartResponse>;
  updateItem: (itemId: string, quantity: number) => Promise<CartResponse>;
  removeItem: (itemId: string) => Promise<CartResponse>;
  clearCart: () => Promise<CartResponse>;
}

const CartContext = createContext<CartContextValue | null>(null);

export function CartProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [cart, setCart] = useState<CartResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isDrawerOpen, setDrawerOpen] = useState(false);

  const refreshCart = useCallback(async (): Promise<CartResponse | null> => {
    if (!user) {
      setCart(null);
      return null;
    }
    setIsLoading(true);
    try {
      const data = await apiRequest<CartResponse>("/api/cart");
      setCart(data);
      return data;
    } finally {
      setIsLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (user) {
      void refreshCart();
    } else {
      setCart(null);
      setDrawerOpen(false);
    }
  }, [user, refreshCart]);

  const addItem = useCallback(
    async (dishId: string, quantity = 1, replaceCart = false): Promise<CartResponse> => {
      const updated = await apiRequest<CartResponse>("/api/cart/items", {
        method: "POST",
        body: { dish_id: dishId, quantity, replace_cart: replaceCart },
      });
      setCart(updated);
      return updated;
    },
    []
  );

  const updateItem = useCallback(async (itemId: string, quantity: number): Promise<CartResponse> => {
    const updated = await apiRequest<CartResponse>(`/api/cart/items/${itemId}`, {
      method: "PATCH",
      body: { quantity },
    });
    setCart(updated);
    return updated;
  }, []);

  const removeItem = useCallback(async (itemId: string): Promise<CartResponse> => {
    const updated = await apiRequest<CartResponse>(`/api/cart/items/${itemId}`, {
      method: "DELETE",
    });
    setCart(updated);
    return updated;
  }, []);

  const clearCart = useCallback(async (): Promise<CartResponse> => {
    const updated = await apiRequest<CartResponse>("/api/cart", { method: "DELETE" });
    setCart(updated);
    return updated;
  }, []);

  return (
    <CartContext.Provider
      value={{
        cart,
        isLoading,
        isDrawerOpen,
        setDrawerOpen,
        refreshCart,
        addItem,
        updateItem,
        removeItem,
        clearCart,
      }}
    >
      {children}
    </CartContext.Provider>
  );
}

export function useCart(): CartContextValue {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error("useCart must be used inside CartProvider");
  return ctx;
}
