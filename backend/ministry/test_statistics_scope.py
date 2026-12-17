from unittest.mock import patch

from django.test import SimpleTestCase
from rest_framework.exceptions import PermissionDenied, ValidationError

from ministry.views import descendant_ids, statistics_governorate_name


class StatisticsScopeTests(SimpleTestCase):
    def test_descendants_include_only_the_selected_branch(self):
        parents = [(1, None), (2, 1), (3, 2), (4, 1), (5, 4)]
        self.assertEqual(descendant_ids(2, parents), {2, 3})

    def test_cycle_does_not_loop(self):
        self.assertEqual(descendant_ids(1, [(1, 2), (2, 1), (3, 2)]), {1, 2, 3})

    @patch('ministry.views.Governorate.objects.filter')
    def test_governorate_requires_permission(self, lookup):
        lookup.return_value.first.return_value.name = 'A'
        self.assertEqual(statistics_governorate_name('1', ['A']), 'A')
        with self.assertRaises(PermissionDenied):
            statistics_governorate_name('1', ['B'])
        self.assertEqual(statistics_governorate_name('1', None), 'A')

    def test_invalid_governorate_is_rejected(self):
        for value in (None, '', 'abc', '-1'):
            with self.assertRaises(ValidationError):
                statistics_governorate_name(value, ['A'])
