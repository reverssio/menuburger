ALTER POLICY branches_public_select ON public.branches TO authenticated;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'branches' AND policyname = 'branches_anon_select'
  ) THEN
    CREATE POLICY branches_anon_select ON public.branches FOR SELECT TO anon USING (is_active = true);
  END IF;
END $$;

ALTER POLICY menu_items_select ON public.menu_items TO authenticated;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'menu_items' AND policyname = 'menu_items_anon_select'
  ) THEN
    CREATE POLICY menu_items_anon_select ON public.menu_items FOR SELECT TO anon USING (is_active = true);
  END IF;
END $$;
