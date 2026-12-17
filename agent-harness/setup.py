from setuptools import find_namespace_packages, setup

setup(
    name="cli-anything-fahinex",
    version="1.0.0",
    description="Agent-native CLI harness for Fahinex POS (retail catalog, stock, sales, shifts, reports, and store settings).",
    author="Fahinex POS",
    python_requires=">=3.10",
    packages=find_namespace_packages(include=["cli_anything.*"]),
    include_package_data=True,
    package_data={
        "cli_anything.fahinex": ["skills/*.md"],
    },
    install_requires=[
        "click>=8.0",
        "prompt_toolkit>=3.0",
        "httpx>=0.27",
    ],
    entry_points={
        "console_scripts": [
            "cli-anything-fahinex=cli_anything.fahinex.fahinex_cli:main",
        ],
    },
)
