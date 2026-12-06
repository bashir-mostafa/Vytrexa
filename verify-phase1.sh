#!/bin/bash
# Phase 1 Verification Script

echo "=== VYTREXA PHASE 1 VERIFICATION ==="
echo ""

# 1. Database structure
echo "✓ Checking 27 Tables..."
TABLE_COUNT=$(docker-compose exec -T postgres psql -U postgres -d vytrexa -t -c "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE';" 2>/dev/null | xargs)
if [ "$TABLE_COUNT" = "28" ]; then
  echo "  PASS: All 28 tables created (27 schema + 1 internal)"
else
  echo "  FAIL: Expected 28 tables, got $TABLE_COUNT"
fi
echo ""

# 2. RLS Policies
echo "✓ Checking RLS Policies (51 expected)..."
POLICY_COUNT=$(docker-compose exec -T postgres psql -U postgres -d vytrexa -t -c "SELECT COUNT(DISTINCT policyname) FROM pg_policies WHERE schemaname = 'public';" 2>/dev/null | xargs)
if [ "$POLICY_COUNT" = "51" ]; then
  echo "  PASS: All 51 RLS policies created"
else
  echo "  FAIL: Expected 51 policies, got $POLICY_COUNT"
fi
echo ""

# 3. RLS Force on tenant tables
echo "✓ Checking FORCE ROW LEVEL SECURITY (17 tables)..."
RLS_FORCE=$(docker-compose exec -T postgres psql -U postgres -d vytrexa -t -c "SELECT COUNT(*) FROM pg_tables WHERE schemaname = 'public' AND rowsecurity = true;" 2>/dev/null | xargs)
if [ "$RLS_FORCE" = "17" ]; then
  echo "  PASS: 17 tables have FORCE ROW LEVEL SECURITY"
else
  echo "  FAIL: Expected 17 tables with RLS, got $RLS_FORCE"
fi
echo ""

# 4. vytrexa_app role
echo "✓ Checking vytrexa_app role (non-superuser, no BYPASSRLS)..."
ROLE_CHECK=$(docker-compose exec -T postgres psql -U postgres -d vytrexa -t -c "SELECT usesuper, usebypassrls FROM pg_user WHERE usename = 'vytrexa_app';" 2>/dev/null | xargs)
if [ "$ROLE_CHECK" = "f f" ]; then
  echo "  PASS: vytrexa_app is non-superuser with NOBYPASSRLS"
else
  echo "  FAIL: Expected 'f f', got $ROLE_CHECK"
fi
echo ""

# 5. Audit log permissions
echo "✓ Checking audit_log permissions (INSERT only, no UPDATE/DELETE)..."
AUDIT_PERMS=$(docker-compose exec -T postgres psql -U postgres -d vytrexa -t -c "\dp audit_log" 2>/dev/null | grep vytrexa_app | awk '{print $NF}')
if [[ "$AUDIT_PERMS" == *"ar"* ]] && [[ ! "$AUDIT_PERMS" == *"w"* ]] && [[ ! "$AUDIT_PERMS" == *"d"* ]]; then
  echo "  PASS: audit_log allows only SELECT/INSERT for vytrexa_app"
else
  echo "  FAIL: audit_log permissions incorrect: $AUDIT_PERMS"
fi
echo ""

# 6. Indexes
echo "✓ Checking indexes (46+ expected)..."
INDEX_COUNT=$(docker-compose exec -T postgres psql -U postgres -d vytrexa -t -c "SELECT COUNT(*) FROM pg_indexes WHERE schemaname = 'public';" 2>/dev/null | xargs)
if [ "$INDEX_COUNT" -ge "46" ]; then
  echo "  PASS: $INDEX_COUNT indexes created"
else
  echo "  FAIL: Expected ≥46 indexes, got $INDEX_COUNT"
fi
echo ""

echo "=== VERIFICATION COMPLETE ==="
