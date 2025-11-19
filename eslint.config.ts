// local helper to avoid requiring the external 'eslint-define-config' package
const defineConfig = <T>(config: T) => config;

export default defineConfig({
    root: true,
    env: {
        node: true,
        es2021: true,
    },
    parser: '@typescript-eslint/parser',
    parserOptions: {
        ecmaVersion: 'latest',
        sourceType: 'module',
        project: ['./tsconfig.json'],
        tsconfigRootDir: __dirname,
    },
    plugins: [
        '@typescript-eslint',
        'import',
        'promise',
        'unused-imports',
        'prettier',
    ],
    extends: [
        'eslint:recommended',
        'plugin:@typescript-eslint/recommended',
        'plugin:import/errors',
        'plugin:import/warnings',
        'plugin:import/typescript',
        'plugin:promise/recommended',
        'plugin:prettier/recommended',
    ],
    rules: {
        // Typescript hygiene
        '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
        '@typescript-eslint/consistent-type-imports': ['error', { prefer: 'type-imports' }],
        '@typescript-eslint/no-explicit-any': 'warn',
        '@typescript-eslint/explicit-module-boundary-types': 'off',
        // Import ordering and cleanup
        'import/order': [
            'error',
            {
                groups: ['builtin', 'external', 'internal', 'parent', 'sibling', 'index'],
                'newlines-between': 'always',
            },
        ],
        'unused-imports/no-unused-imports': 'error',
        'unused-imports/no-unused-vars': ['warn', { vars: 'all', args: 'after-used', argsIgnorePattern: '^_' }],
        // Node / runtime
        'no-console': 'off', // bots commonly log to console
        'no-var': 'error',
        'prefer-const': ['error', { destructuring: 'all' }],
        'no-implicit-coercion': 'warn',
        // Prettier
        'prettier/prettier': ['error', { singleQuote: true, trailingComma: 'all', printWidth: 100 }],
    },
    settings: {
        'import/resolver': {
            typescript: {},
            node: {
                extensions: ['.js', '.ts'],
            },
        },
    },
    overrides: [
        {
            files: ['**/*.test.ts', '**/*.spec.ts', 'test/**'],
            env: { jest: true },
            rules: {
                '@typescript-eslint/no-explicit-any': 'off',
            },
        },
        {
            files: ['scripts/**', 'bin/**'],
            rules: {
                '@typescript-eslint/no-var-requires': 'off',
            },
        },
    ],
});