from django.db import migrations


MINISTRY_CHECK = "COALESCE(NULLIF(current_setting('custom.app.is_ministry_staff', true), ''), 'false') = 'true'"
TENANT_CHECK = "organization_id = COALESCE(NULLIF(current_setting('app.current_tenant_id', true), '')::bigint, -1)"


class Migration(migrations.Migration):
    dependencies = [('accounts', '0010_accounts_access_completion')]

    operations = [
        migrations.RunSQL(
            sql=f"""
                CREATE POLICY policy_membership_insert
                ON public.membership FOR INSERT TO public
                WITH CHECK (({TENANT_CHECK}) OR ({MINISTRY_CHECK}));
                CREATE POLICY policy_membership_update
                ON public.membership FOR UPDATE TO public
                USING (({TENANT_CHECK}) OR ({MINISTRY_CHECK}))
                WITH CHECK (({TENANT_CHECK}) OR ({MINISTRY_CHECK}));
                CREATE POLICY policy_membership_delete
                ON public.membership FOR DELETE TO public
                USING (({TENANT_CHECK}) OR ({MINISTRY_CHECK}));
            """,
            reverse_sql="""
                DROP POLICY IF EXISTS policy_membership_insert ON public.membership;
                DROP POLICY IF EXISTS policy_membership_update ON public.membership;
                DROP POLICY IF EXISTS policy_membership_delete ON public.membership;
            """,
        ),
    ]
